import 'dotenv/config';
import crypto from 'node:crypto';
import dnsSync from 'node:dns';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import express from 'express';
import type { Request, Response } from 'express';
import { registerXtreamRoutes } from './src/server/xtream.ts';
import {
  ARAB_COUNTRY_CODES,
  ARAB_SUBREGIONS,
  CHANNEL_PACKAGES,
  CONTINENT_DEFINITIONS,
  LANGUAGE_DEFINITIONS,
  getArabRegionCodes,
  getCategoryNameAr,
  getContinentForCountry,
  getCountryNameAr,
  mapIso3ToLanguageCode,
} from './src/data/translations.ts';
import type {
  CatalogMeta,
  ChannelsResponse,
  ContentRating,
  FootballMatch,
  FreeMovie,
  MatchesResponse,
  MatchedBroadcastChannel,
  MatchLeagueMeta,
  MatchState,
  MoviesResponse,
  MovieStreamInfo,
  StreamSource,
  TvArabRegion,
  TvCategory,
  TvChannel,
  TvContinent,
  TvCountry,
  TvLanguageMeta,
} from './src/types/tv.ts';

dnsSync.setDefaultResultOrder('ipv4first');

const PORT = Number(process.env.PORT || 3000);
const IPTV_API_BASE = 'https://iptv-org.github.io/api';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const REFRESH_COOLDOWN_MS = 60 * 1000;
const MAX_REDIRECTS = 4;
const STREAM_PROXY_TIMEOUT_MS = 12000;

// Ephemeral in-memory HMAC key for signing rewritten HLS playlist segment/variant URLs
const HMAC_SECRET = crypto.randomBytes(32);

interface RawCountry {
  name: string;
  code: string;
  languages?: string[];
  flag?: string;
}

interface RawCategory {
  id: string;
  name: string;
}

interface RawChannel {
  id: string;
  name: string;
  alt_names?: string[];
  network?: string | null;
  country: string;
  categories?: string[];
  is_nsfw?: boolean;
  closed?: string | null;
  website?: string | null;
}

interface RawStream {
  channel: string | null;
  feed?: string | null;
  title?: string | null;
  url: string;
  quality?: string | null;
  labels?: string[];
}

interface RawLogo {
  channel: string;
  in_use?: boolean;
  url: string;
}

interface CatalogStore {
  channels: TvChannel[];
  channelById: Map<string, TvChannel>;
  streamUrlById: Map<string, string>;
  streamRefererById: Map<string, string>;
  countryMap: Map<string, RawCountry>;
  categoryMap: Map<string, RawCategory>;
  meta: CatalogMeta;
  loadedAt: number;
}

interface HealthEntry {
  ok: boolean;
  checkedAt: number;
}

const HEALTH_CACHE_FILE = '/tmp/worldtv-stream-health.json';
const HEALTH_TTL_MS = 4 * 60 * 60 * 1000;
const STREAM_CHECK_TIMEOUT_MS = 4500;
const STREAM_READ_TIMEOUT_MS = 2500;

let cachedCatalog: CatalogStore | null = null;
let inflightLoad: Promise<CatalogStore> | null = null;
let lastManualRefreshAt = 0;
let healthCacheLoaded = false;
let saveTimer: NodeJS.Timeout | null = null;

const streamHealthMap = new Map<string, HealthEntry>();
const inflightChecks = new Map<string, Promise<boolean>>();

function parseQualityScore(quality: string | null | undefined): number {
  if (!quality) return 0;
  const match = quality.match(/(\d{3,4})p/i);
  if (match) return Number(match[1]);
  if (quality.toLowerCase().includes('4k') || quality.includes('2160')) return 2160;
  return 0;
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const ADULT_PATTERN = /\b(xxx|nsfw|porn|erotic|playboy|hustler|brazzers|dorcel|sex|adult\s+only|adults\s+only|for\s+adults)\b|(\+18|18\+|للكبار|إباحي|اباحي)/i;
const MOVIES_CLIPS_CATEGORIES = new Set(['movies', 'series', 'classic', 'comedy', 'entertainment', 'animation']);
const MOVIES_CLIPS_PATTERN = /\b(movie|movies|cinema|film|films|clips|series|vod|box\s?office|mbc\s?2|mbc\s?max|mbc\s?action|rotana\s?cinema|aflam|zee\s?aflam)\b|(أفلام|افلام|سينما|مسلسلات|مقاطع)/i;

const PREMIER_LEAGUE_FREE_CHANNEL_IDS = new Set([
  'CBCSport.az',
  'AzTV.az',
  'beINSportsUSA.us',
  'beINSPORTSXTRA.us',
  'NBCSportsNOW.us',
  'GolazoNetwork.us',
  'CBSSportsGolazoNetwork.us',
  'PremierSports.ph',
  'PremierSports2.ph',
  'talkSPORT.uk',
  'Futbol.tj',
  'VarzeshTV.ir',
  'SetantaSports1Eurasia.ie',
  'SetantaSports.uk',
  'SkySportsNews.uk',
]);

const PRIORITY_CATEGORY_ORDER = ['sport'];

const PACKAGE_SOURCE_MAP = new Map<string, Set<string>>(
  CHANNEL_PACKAGES.map((pkg) => [pkg.id, new Set(pkg.sourceCategories)]),
);

function detectChannelLanguages(
  name: string,
  altNames: string[],
  countryCode: string,
  rawCountry?: RawCountry,
  isExtractedSport = false,
): string[] {
  const langs = new Set<string>();
  const combinedText = `${name} ${altNames.join(' ')}`;

  if (
    ARAB_COUNTRY_CODES.has(countryCode) ||
    /[\u0600-\u06FF]/.test(combinedText) ||
    /\(عربي\)|\barabic\b/i.test(combinedText)
  ) {
    langs.add('ar');
  }
  if (/\(إنجليزي\)|\benglish\b/i.test(combinedText)) {
    langs.add('en');
  }
  if (/\(فرنسي\)|\bfrench\b|\bfrançais\b/i.test(combinedText)) {
    langs.add('fr');
  }
  if (/\(تركي\)|\bturkish\b|\btürk/i.test(combinedText)) {
    langs.add('tr');
  }

  if (rawCountry?.languages) {
    for (const iso3 of rawCountry.languages) {
      const mapped = mapIso3ToLanguageCode(iso3);
      if (mapped) langs.add(mapped);
    }
  }

  if (isExtractedSport && langs.size === 0) {
    langs.add('ar');
  }

  return Array.from(langs);
}

function getCategoryFallbackNameEn(id: string): string {
  if (id === 'sport') return 'sport';
  return id;
}

function compareCategoriesByPriority(a: TvCategory, b: TvCategory): number {
  const aIdx = PRIORITY_CATEGORY_ORDER.indexOf(a.id);
  const bIdx = PRIORITY_CATEGORY_ORDER.indexOf(b.id);
  if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
  if (aIdx !== -1) return -1;
  if (bIdx !== -1) return 1;
  return b.channelCount - a.channelCount;
}
const YOUTUBE_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const MOVIES_CACHE_TTL = 2 * 60 * 60 * 1000;
const MOVIES_CACHE_FILE = '/tmp/worldtv-youtube-movies.json';
const youtubeEmbedCache = new Map<string, { ok: boolean; at: number }>();

function extractYoutubeEmbedVideoId(url: string): string | null {
  const m = url.match(/^https:\/\/www\.youtube\.com\/embed\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
  return m ? m[1] : null;
}

async function verifyYoutubeEmbeddable(videoId: string): Promise<boolean> {
  const cached = youtubeEmbedCache.get(videoId);
  if (cached && Date.now() - cached.at < MOVIES_CACHE_TTL) {
    return cached.ok;
  }
  let ok = false;
  try {
    const res = await fetch(`https://www.youtube.com/embed/${encodeURIComponent(videoId)}`, {
      signal: AbortSignal.timeout(4500),
      headers: { 'User-Agent': YOUTUBE_BROWSER_UA },
    });
    if (res.ok) {
      const html = await res.text();
      const blocked =
        /UNPLAYABLE|Playback on other websites has been disabled|Video unavailable|LOGIN_REQUIRED|EMBEDDING_DISABLED|PRIVATE_VIDEO|This video is not available/i.test(
          html,
        );
      ok = !blocked && /ytcfg\.set|"status":"OK"/i.test(html);
    }
  } catch {
    ok = false;
  }
  youtubeEmbedCache.set(videoId, { ok, at: Date.now() });
  return ok;
}

function isAdultChannel(name: string, categories: string[], isNsfwFlag?: boolean): boolean {
  if (isNsfwFlag) return true;
  if (categories.some((c) => c === 'xxx' || c === 'skoly')) return true;
  return ADULT_PATTERN.test(`${name} ${categories.join(' ')}`);
}

const CHRISTIAN_NETWORK_EXPLICIT_PATTERN =
  /\b(christian|catholic|catolic|cat[oó]lic[ao]?|evangelic|evang[eé]l|pentecost|adventist|baptist|lutheran|methodist|presbyterian|orthodox|anglican|protestant|gospel|jes[uú]s|christ|cristo|cristian[ao]?|iglesia|[eé]glise|eglise|chiesa|kirche|igreja|church|biblia|bible|ewtn|tbn|tbnpacific|tbnuk|tbnarmenia|tbnukraine|daystar|3abn|hope\s*channel|hope4life|betterlife|vidamejor|god\s*tv|godstands|godhouse|sonlife|cbn|ucb|shalom\s*world|shalomtv|bethel|enlace|esne|elsembrador|vatican|telepace|tv\s*maria|tvmaria|redevida|pai\s*eterno|aparecida|can[cç][aã]o\s*nova|tv\s*universal|unife|templodesalomao|tv\s*mana|tvmana|lourdes|maranatha|purapalabra|teleadoracion|nuevotiempo|novo\s*tempo|esperanza|angelus|miracle|cruzada|ministry|ministries|prophetic|yeshua|yeshoua|yadah|emmanuel\s*tv|ctni|llbn|amazing\s*facts|kto|trwam|vera\s*24|vera24|tsargrad|vision\s*heaven|winners\s*chapel|loveworld|voix\s*de\s*la\s*croix|j[eé]sus\s*vous\s*aime|virgen\s*de|diocesis|di[oó]cesis|arquidioces|parroquia|padre\s*cicero|terceiro\s*anjo|voz\s*del\s*cielo|leon\s*de\s*juda|cristovision|teleradio\s*pace|tele\s*padre\s*pio|4e\.gr|voice\s*of\s*god|joshua\s*tv|isaac\s*tv|grace\s*network|watchmen\s*christian|superchannel|watc|wlmb|wtgl|wggn|wlla|wcod|wgod|aghapy|coptic|noursat|nour\s*al\s*koddass|nour\s*el\s*shabeb|nour\s*al\s*sharq|nour\s*mariam|nourtv\.net|nourtv\.ae|tele\s*lumiere|sat\s*7|sat7|koogi|me-?sat|metv\.org|al\s*karma|alkarma|elbeshara|alhorreya|al\s*horreya|malakoot|logos\s*tv|abnsat|abnturkey|ishtartv|mohabat|cycnow|charityradiotv|charitytv|voie-?tv|subhavaartha|rth-?tv2\s*gospel|telesandomenico|tv2000|tvca|tvgracia|uncion|vtv\s*canal\s*17|way\s*tv|wclo|welu|whole\s*word|sanjose\s*tv|san\s*jos[eé]|rcc\s*tv|real\s*life\s*network|rede\s*gospel|reforma\s*tv|rhema\s*tv|riddim|rit\s*tv|rlw\s*tv|rt\s*jva|rtn\s*chicago|rtv\s*pendimi|rtvc|sion\s*tv|spirit\s*tv|sumtv|tv\s*estrella|televida|urejesho|vida\s*nueva|vision\s*latina|gcn\s*america|gcn\.kr|good\s*tv|ibn\s*tv|iglesia\s*del\s*camino|rutc|aaseervatham|angel\s*tv|apostol|aradana|awakening\s*tv|cgntv|madha\s*tv|medjugorje|maria\s*plus|nijam\s*tv|nireekshana|4veh|shelanu|shubhsandesh|mercytv\.in)\b|(قبط|أغابي|اغابي|نورسات|كووجي|سات\s*7|الكرمة|الحرية|البشارة|الملكوت|نور القداس|نور مريم|نور الشباب|مسيح|كنيسة|كنائس|إنجيل|انجيل|يسوع|المسيح|أرثوذكس|كاثوليك|بروتستانت)/i;

const ISLAMIC_RELIGIOUS_PATTERN =
  /\b(quran|koran|qur.?an|islam|muslim|sunnah|sunna|sonnah|makkah|mecca|madinah|medina|iqraa|majd|resalah|azhar|azhari|imam|ahlulbayt|ahlou\s*sunnah|karbala|hussein|fatima|zahra|zaynab|mahdi|mahdawi|huda|peace\s*tv|da.?wah|ummah|shia|sunni|nabi|rasoul|rasul|muhammad|zitouna|wesal|safaa|khadijah|baqir|alkawthar|velayat|fajar|albahjah|rodja|yufid|insan|muhammadiyah|salam|rahma|alnas|annoor|tawaf|diyanet|nabawi|assirat|abbassia|aimma|istiqama|jawadain|maaref|rafidain|sahat|wilayah|amozhgary|ashiil|ethraa|lalegul|dost|madani|marjaeyat|naajiya|paigham|thaqalayn|fazal|ahsan|wafa\s*tarim|qurain|dmi|mgi|lingkar|zainabia|habib|sharjah|ch4teen|safeer|khalid|hikma|noor\s*dubai|irfan|eman|iman|tanzil|furqan|tarim|aswaja|masjid|haramain|mta\d*|ahmadiyya|deen|barakah|tawheed|tawhid|hadith|eslah|a2i\s*religion)\b|(قرآن|القرآن|السنة|إسلام|اسلام|مسلم|اقرأ|المجد|الرسالة|الرساله|الأزهر|الإمام|الحسين|كربلاء|مكة|المدينة|الرحمة|الناس|وصال|صفا|الهدى|الندى|الزيتونة|إيمان|الأئمة|الاستقامة|الساحات|مهدويون|التنبيه النبوي|الشارقة)/i;

const NON_CHRISTIAN_OTHER_RELIGIOUS_PATTERN =
  /\b(bhakti|sadhna|aastha|sanskar|vedic|veda|sankara|shri|sai|sairam|hari|sikh|gsabha|buddh|bbs\s*tv|bbsi|wbs\s*tv|dhamma|daai|tzuchi|jew|jewish|torah|hidabroot|kabbalah|tirth|paras|jin|darshan|sadvidya|valam|zillarbarta|wisehumantv|ando\s*tv|saang|ragni|village\s*tv|aadinath|adhyatm|amrit\s*gurbani|anand\s*tv|boonniyom|channel\s*divya|dharm|divya\s*bhajan|divyavani|fateh\s*tv|hare\s*krsna|hindu|mangalmay|namdhari|ptc\s*simran|padharo|peace\s*of\s*mind|jayatv|lakshya|cvrom|dheeran)\b/i;

const CHRISTIAN_RELIGIOUS_COUNTRIES = new Set([
  'US', 'CA', 'UK', 'AU', 'NZ', 'IE', 'FR', 'DE', 'IT', 'ES', 'PT', 'PL', 'RO', 'GR',
  'RU', 'UA', 'NL', 'BE', 'CH', 'AT', 'NO', 'SE', 'DK', 'FI', 'MT', 'VA', 'HU', 'BA',
  'CZ', 'SK', 'LT', 'LV', 'EE', 'SI', 'HR', 'RS', 'BG', 'GE', 'AM', 'MD', 'BY',
  'BR', 'MX', 'AR', 'CO', 'PE', 'CL', 'VE', 'EC', 'BO', 'PY', 'UY', 'CR', 'PA', 'GT',
  'HN', 'SV', 'NI', 'DO', 'PR', 'CU', 'JM', 'TT', 'SR', 'SX', 'BQ', 'VI', 'WS', 'HT',
  'PH', 'NG', 'KE', 'TZ', 'GH', 'ZA', 'UG', 'ZW', 'ZM', 'MW', 'RW', 'CD', 'CI', 'CM',
  'TG', 'BJ', 'AO', 'MZ', 'ET', 'CY', 'LB', 'EG',
]);

function isChristianReligiousChannel(
  ch: {
    id: string;
    name: string;
    country?: string | null;
    website?: string | null;
    network?: string | null;
    alt_names?: string[];
  },
  cats: string[],
): boolean {
  const isReligiousCat = cats.includes('religious');
  const isEntertainmentOnly = !isReligiousCat && (cats.includes('series') || cats.includes('movies'));
  if (isEntertainmentOnly) return false;

  const altText = Array.isArray(ch.alt_names) ? ch.alt_names.join(' ') : '';
  const combined = `${ch.id} ${ch.name} ${ch.network || ''} ${ch.website || ''} ${altText}`;

  if (CHRISTIAN_NETWORK_EXPLICIT_PATTERN.test(combined)) {
    return true;
  }

  if (!isReligiousCat) {
    return false;
  }

  if (ISLAMIC_RELIGIOUS_PATTERN.test(combined) || NON_CHRISTIAN_OTHER_RELIGIOUS_PATTERN.test(combined)) {
    return false;
  }

  const country = (ch.country || '').toUpperCase();
  if (country === 'IN' && /\bmercy\s*tv\b/i.test(combined)) {
    return true;
  }

  return CHRISTIAN_RELIGIOUS_COUNTRIES.has(country);
}

function classifyChannelContent(name: string, categories: string[]): ContentRating {
  const joined = `${name} ${categories.join(' ')}`;
  if (categories.some((c) => MOVIES_CLIPS_CATEGORIES.has(c.toLowerCase())) || MOVIES_CLIPS_PATTERN.test(joined)) {
    return 'movies_clips';
  }
  return 'general';
}

function isStreamGeoBlocked(stream: StreamSource): boolean {
  if (stream.labels.some((label) => label.toLowerCase().includes('geo-block'))) {
    return true;
  }
  if (stream.title && /geo[-\s]?block/i.test(stream.title)) {
    return true;
  }
  return false;
}

function getStreamHealthKey(url: string, referer?: string | null): string {
  return referer ? `${url}::ref=${referer}` : url;
}

function isHealthFresh(url: string, referer?: string | null): HealthEntry | null {
  const key = getStreamHealthKey(url, referer);
  const entry = streamHealthMap.get(key);
  if (!entry) return null;
  if (Date.now() - entry.checkedAt > HEALTH_TTL_MS) {
    streamHealthMap.delete(key);
    return null;
  }
  return entry;
}

async function ensureHealthCacheLoaded(): Promise<void> {
  if (healthCacheLoaded) return;
  healthCacheLoaded = true;
  try {
    const raw = await fs.readFile(HEALTH_CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, HealthEntry>;
    const now = Date.now();
    for (const [url, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.ok === 'boolean' && typeof entry.checkedAt === 'number') {
        if (now - entry.checkedAt <= HEALTH_TTL_MS) {
          streamHealthMap.set(url, entry);
        }
      }
    }
  } catch {
    // Ignore missing or unreadable temp cache
  }
}

function scheduleHealthCacheSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const obj: Record<string, HealthEntry> = {};
    const now = Date.now();
    for (const [url, entry] of streamHealthMap.entries()) {
      if (now - entry.checkedAt <= HEALTH_TTL_MS) {
        obj[url] = entry;
      }
    }
    fs.writeFile(HEALTH_CACHE_FILE, JSON.stringify(obj), 'utf8').catch(() => {});
  }, 5000);
}

async function verifyStreamUrl(
  url: string,
  forceCheck = false,
  referer?: string | null,
): Promise<boolean> {
  const cacheKey = getStreamHealthKey(url, referer);
  if (!forceCheck) {
    const existing = isHealthFresh(url, referer);
    if (existing) return existing.ok;
  }

  const inflight = inflightChecks.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<boolean> => {
    let ok = false;
    try {
      const ytId = extractYoutubeEmbedVideoId(url);
      if (ytId) {
        ok = await verifyYoutubeEmbeddable(ytId);
        return ok;
      }

      const checkTimeoutMs = forceCheck ? 8500 : STREAM_CHECK_TIMEOUT_MS;
      const { response, finalUrl } = await fetchWithSafeRedirects(url, checkTimeoutMs, referer);
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return false;
      }

      const ct = (response.headers.get('content-type') || '').toLowerCase();
      const lowerUrl = finalUrl.toLowerCase();

      if (
        ct.includes('text/html') ||
        ct.includes('application/xhtml') ||
        ct.includes('application/json') ||
        ct.includes('image/') ||
        ct.includes('dash+xml') ||
        lowerUrl.includes('.mpd')
      ) {
        await response.body?.cancel().catch(() => {});
        return false;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        return false;
      }

      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      const readDeadline = Date.now() + STREAM_READ_TIMEOUT_MS;

      try {
        while (totalBytes < 16384 && Date.now() < readDeadline) {
          const remaining = Math.max(100, readDeadline - Date.now());
          const readPromise = reader.read();
          const timeoutPromise = new Promise<{ done: true; value: undefined }>((resolve) => {
            setTimeout(() => resolve({ done: true, value: undefined }), remaining);
          });
          const result = await Promise.race([readPromise, timeoutPromise]);
          if (result.done || !result.value) break;
          chunks.push(result.value);
          totalBytes += result.value.byteLength;
          // For binary MP4/WebM streams, 512 bytes is enough to confirm active stream
          if (
            (ct.includes('video/mp4') || ct.includes('video/webm') || ct.includes('video/ogg')) &&
            totalBytes >= 512
          ) {
            break;
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
      }

      if (totalBytes === 0) {
        return false;
      }

      const combined = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      const textSample = combined.toString('utf8', 0, Math.min(combined.length, 16384));
      const trimmed = textSample.trimStart();
      const lowerSample = trimmed.slice(0, 512).toLowerCase();

      if (
        lowerSample.startsWith('<!doctype') ||
        lowerSample.startsWith('<html') ||
        lowerSample.startsWith('<head') ||
        lowerSample.startsWith('<body') ||
        lowerSample.startsWith('<?xml') ||
        lowerSample.includes('<html')
      ) {
        return false;
      }

      const isHlsPlaylist =
        ct.includes('mpegurl') ||
        /\.m3u8?(\?|$)/i.test(lowerUrl) ||
        trimmed.startsWith('#EXTM3U');

      if (isHlsPlaylist) {
        if (!trimmed.includes('#EXTM3U')) return false;
        const lines = textSample.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const hasMediaEntry = lines.some(
          (l) => !l.startsWith('#') || l.startsWith('#EXTINF') || l.startsWith('#EXT-X-STREAM-INF'),
        );
        ok = hasMediaEntry;
        return ok;
      }

      const isDirectPlayableVideo =
        /\.(mp4|webm|ogg)(\?|$)/i.test(lowerUrl) ||
        ct.includes('video/mp4') ||
        ct.includes('video/webm') ||
        ct.includes('video/ogg');

      if (isDirectPlayableVideo) {
        ok = true;
        return true;
      }

      // Raw MPEG-TS / UDP / non-HLS streams cannot play in browser hls.js or <video>
      ok = false;
      return false;
    } catch {
      ok = false;
      return false;
    } finally {
      streamHealthMap.set(cacheKey, { ok, checkedAt: Date.now() });
      scheduleHealthCacheSave();
      inflightChecks.delete(cacheKey);
    }
  })();

  inflightChecks.set(cacheKey, task);
  return task;
}

type VerifyStreamTarget = string | { url: string; referer?: string | null };

async function verifyUrlsConcurrently(
  urls: VerifyStreamTarget[],
  concurrency = 25,
  forceCheck = false,
): Promise<void> {
  const dedup = new Map<string, { url: string; referer?: string | null }>();
  for (const item of urls) {
    const url = typeof item === 'string' ? item : item.url;
    const referer = typeof item === 'string' ? null : item.referer ?? null;
    const key = getStreamHealthKey(url, referer);
    if (!dedup.has(key) && (forceCheck || !isHealthFresh(url, referer))) {
      dedup.set(key, { url, referer });
    }
  }
  const unique = [...dedup.values()];
  if (unique.length === 0) return;

  let index = 0;
  const workerCount = Math.min(concurrency, unique.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (index < unique.length) {
        const current = unique[index++];
        if (current) {
          await verifyStreamUrl(current.url, forceCheck, current.referer);
        }
      }
    }),
  );
}

function buildContinentsMeta(countries: TvCountry[]): TvContinent[] {
  const result: TvContinent[] = [];
  for (const def of CONTINENT_DEFINITIONS) {
    let channelCount = 0;
    let countryCount = 0;
    for (const country of countries) {
      if (country.continent === def.code) {
        channelCount += country.channelCount;
        countryCount += 1;
      }
    }
    if (channelCount > 0) {
      result.push({
        code: def.code,
        nameAr: def.nameAr,
        icon: def.icon,
        channelCount,
        countryCount,
      });
    }
  }
  return result;
}

function buildArabRegionsMeta(countries: TvCountry[]): TvArabRegion[] {
  const result: TvArabRegion[] = [];
  for (const def of ARAB_SUBREGIONS) {
    let channelCount = 0;
    let countryCount = 0;
    for (const country of countries) {
      if (def.countries.has(country.code)) {
        channelCount += country.channelCount;
        countryCount += 1;
      }
    }
    if (channelCount > 0) {
      result.push({
        code: def.code,
        nameAr: def.nameAr,
        icon: def.icon,
        channelCount,
        countryCount,
      });
    }
  }
  return result;
}

function buildLanguagesMeta(channels: TvChannel[]): TvLanguageMeta[] {
  const counts = new Map<string, number>();
  for (const ch of channels) {
    if (!ch.languages) continue;
    for (const lang of ch.languages) {
      counts.set(lang, (counts.get(lang) || 0) + 1);
    }
  }
  const result: TvLanguageMeta[] = [];
  for (const def of LANGUAGE_DEFINITIONS) {
    const channelCount = counts.get(def.code) || 0;
    if (channelCount > 0) {
      result.push({
        code: def.code,
        nameAr: def.nameAr,
        channelCount,
      });
    }
  }
  return result;
}

function buildPackageCategories(channels: TvChannel[]): TvCategory[] {
  const categories: TvCategory[] = [];

  // Preserve standalone live 'sport' channel category first if present
  let sportCount = 0;
  for (const ch of channels) {
    if (ch.categories.includes('sport')) {
      sportCount += 1;
    }
  }
  if (sportCount > 0) {
    categories.push({
      id: 'sport',
      nameEn: 'sport',
      nameAr: 'sport',
      channelCount: sportCount,
    });
  }

  for (const pkg of CHANNEL_PACKAGES) {
    const sourceSet = PACKAGE_SOURCE_MAP.get(pkg.id);
    if (!sourceSet) continue;
    let count = 0;
    for (const ch of channels) {
      if (ch.categories.some((c) => sourceSet.has(c.toLowerCase()))) {
        count += 1;
      }
    }
    if (count > 0) {
      categories.push({
        id: pkg.id,
        nameEn: pkg.nameEn,
        nameAr: pkg.nameAr,
        channelCount: count,
      });
    }
  }

  return categories;
}

function rebuildStoreMeta(store: CatalogStore): void {
  const countryCounts = new Map<string, number>();
  const channelById = new Map<string, TvChannel>();
  let totalStreams = 0;
  let arabChannelCount = 0;

  for (const ch of store.channels) {
    channelById.set(ch.id, ch);
    totalStreams += ch.streams.length;
    countryCounts.set(ch.country, (countryCounts.get(ch.country) || 0) + 1);
    if (ARAB_COUNTRY_CODES.has(ch.country)) {
      arabChannelCount++;
    }
  }

  const countries: TvCountry[] = [];
  for (const [code, count] of countryCounts.entries()) {
    const rawC = store.countryMap.get(code);
    countries.push({
      code,
      nameEn: rawC?.name || code,
      nameAr: getCountryNameAr(code, rawC?.name || code),
      flag: rawC?.flag || '🌐',
      continent: getContinentForCountry(code),
      channelCount: count,
      isArab: ARAB_COUNTRY_CODES.has(code),
    });
  }
  countries.sort((a, b) => b.channelCount - a.channelCount);

  const continents = buildContinentsMeta(countries);
  const arabRegions = buildArabRegionsMeta(countries);
  const languages = buildLanguagesMeta(store.channels);
  const categories = buildPackageCategories(store.channels);

  store.channelById = channelById;
  store.meta = {
    continents,
    arabRegions,
    languages,
    countries,
    categories,
    totalChannels: store.channels.length,
    totalStreams,
    arabChannelCount,
    updatedAt: new Date().toISOString(),
  };
}

function pruneDeadFromStore(store: CatalogStore): number {
  let changed = false;
  let removedChannels = 0;
  const surviving: TvChannel[] = [];

  for (const ch of store.channels) {
    const liveStreams = ch.streams.filter((s) => {
      const h = isHealthFresh(s.url, s.referer);
      return !h || h.ok;
    });

    if (liveStreams.length !== ch.streams.length) {
      changed = true;
    }

    if (liveStreams.length === 0) {
      removedChannels++;
      changed = true;
      continue;
    }

    if (liveStreams.length !== ch.streams.length) {
      ch.streams = liveStreams;
      const hasOpen = liveStreams.some((s) => !isStreamGeoBlocked(s));
      ch.isGeoRestricted = false;
      ch.hasOpenStream = hasOpen;
    }

    surviving.push(ch);
  }

  if (changed) {
    store.channels = surviving;
    rebuildStoreMeta(store);
  }

  return removedChannels;
}

function startBackgroundVerification(store: CatalogStore): void {
  (async () => {
    await new Promise((r) => setTimeout(r, 1500));
    const batchSize = 30;
    while (cachedCatalog === store) {
      const urlsToCheck: VerifyStreamTarget[] = [];
      for (const ch of store.channels) {
        for (const s of ch.streams) {
          if (!isHealthFresh(s.url, s.referer)) {
            urlsToCheck.push({ url: s.url, referer: s.referer });
            if (urlsToCheck.length >= batchSize) break;
          }
        }
        if (urlsToCheck.length >= batchSize) break;
      }

      if (urlsToCheck.length === 0) break;

      await verifyUrlsConcurrently(urlsToCheck, 12);
      if (cachedCatalog !== store) break;
      pruneDeadFromStore(store);
      await new Promise((r) => setTimeout(r, 200));
    }
  })().catch((err) => {
    console.error('Background verification error:', err instanceof Error ? err.message : err);
  });
}

const KOORARENA_SHARE_URL = 'https://share.google/ySTBwgoW7xxCJH8Qe';
const KOORARENA_FALLBACK_URL = 'https://koorarena.com/';

interface DiscoveredSportStream {
  url: string;
  referer: string;
  quality: string | null;
  title: string;
}

interface DiscoveredSportChannel {
  slug: string;
  name: string;
  altNames: string[];
  website: string;
  streams: DiscoveredSportStream[];
}

async function extractM3u8StreamsFromPlayerTree(
  pageUrl: string,
  referer: string,
  depth = 0,
  visited = new Set<string>(),
): Promise<DiscoveredSportStream[]> {
  if (depth > 4 || visited.has(pageUrl) || !isSafeHttpUrl(pageUrl)) return [];
  visited.add(pageUrl);

  const found: DiscoveredSportStream[] = [];
  try {
    await assertPublicHttpUrl(pageUrl);
    const res = await fetch(pageUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(5500),
      headers: {
        'User-Agent': YOUTUBE_BROWSER_UA,
        ...(referer ? { Referer: referer } : {}),
      },
    });
    if (!res.ok) return [];
    const html = await res.text();
    const pageOrigin = `${new URL(res.url || pageUrl).origin}/`;

    for (const m of html.matchAll(/https?:\/\/[^"'\s<>`]+\.m3u8[^"'\s<>`]*/gi)) {
      if (isSafeHttpUrl(m[0])) {
        found.push({
          url: m[0],
          referer: pageOrigin,
          quality: /720p/i.test(m[0]) ? '720p' : /1080p/i.test(m[0]) ? '1080p' : /480p/i.test(m[0]) ? '480p' : null,
          title: 'بث رياضي مباشر',
        });
      }
    }

    for (const m of html.matchAll(/AlbaPlayerControl\(\s*["']([A-Za-z0-9+/=]{12,})["']/g)) {
      try {
        const decoded = Buffer.from(m[1], 'base64').toString('utf8').trim();
        if (isSafeHttpUrl(decoded)) {
          found.push({
            url: decoded,
            referer: pageOrigin,
            quality: /720p/i.test(decoded) ? '720p' : /1080p/i.test(decoded) ? '1080p' : /480p/i.test(decoded) ? '480p' : null,
            title: 'سيرفر البث الرئيسي',
          });
        }
      } catch {
        // Ignore invalid base64 payload
      }
    }

    const servLinks = [
      ...new Set(
        [...html.matchAll(/href=["'](https?:\/\/[^"']+\?serv=\d+)["']/gi)].map((m) => m[1]),
      ),
    ].slice(0, 4);

    const iframes = [
      ...new Set(
        [...html.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]),
      ),
    ]
      .filter((u) => isSafeHttpUrl(u))
      .slice(0, 4);

    const nextTargets = [...servLinks, ...iframes].filter((u) => !visited.has(u));
    for (const target of nextTargets) {
      const sub = await extractM3u8StreamsFromPlayerTree(target, res.url || pageUrl, depth + 1, visited);
      found.push(...sub);
    }
  } catch {
    // Ignore transient upstream timeout
  }
  return found;
}

async function discoverKoorarenaSportChannels(): Promise<DiscoveredSportChannel[]> {
  let rootOrigin = KOORARENA_FALLBACK_URL;
  let rootHtml = '';

  for (const entryUrl of [KOORARENA_SHARE_URL, KOORARENA_FALLBACK_URL]) {
    try {
      const res = await fetch(entryUrl, {
        redirect: 'follow',
        signal: AbortSignal.timeout(7000),
        headers: { 'User-Agent': YOUTUBE_BROWSER_UA },
      });
      if (res.ok) {
        const text = await res.text();
        if (text && /koorarena|kooralive|matches/i.test(text)) {
          rootOrigin = `${new URL(res.url || entryUrl).origin}/`;
          rootHtml = text;
          break;
        }
      }
    } catch {
      // Fall back cleanly
    }
  }

  const channelPages = new Map<string, { slug: string; title: string; link: string }>();
  const kooraliveOrigins = new Set<string>();

  for (const m of rootHtml.matchAll(/https?:\/\/kooralive[^"'\s<>]+/gi)) {
    try {
      const parsed = new URL(m[0]);
      kooraliveOrigins.add(parsed.origin);
      const slug = parsed.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
      if (slug && !slug.includes('matches')) {
        channelPages.set(slug, { slug, title: slug, link: parsed.toString() });
      }
    } catch {
      // Ignore malformed link
    }
  }

  // Also query WordPress pages API on each discovered kooralive host to uncover all active channel pages
  for (const host of kooraliveOrigins) {
    try {
      const apiRes = await fetch(`${host}/wp-json/wp/v2/pages?per_page=100`, {
        signal: AbortSignal.timeout(6000),
        headers: { 'User-Agent': YOUTUBE_BROWSER_UA, Referer: rootOrigin },
      });
      if (!apiRes.ok) continue;
      const pages = (await apiRes.json()) as Array<{
        slug?: string;
        link?: string;
        title?: { rendered?: string };
        content?: { rendered?: string };
      }>;
      for (const p of pages) {
        const slug = (p.slug || '').trim().toLowerCase();
        if (!slug || slug.includes('matches') || !p.link || !isSafeHttpUrl(p.link)) continue;
        const rawTitle = (p.title?.rendered || slug).replace(/<[^>]+>/g, '').trim();
        const cleanTitle =
          rawTitle
            .replace(/&#8211;|&ndash;/g, '-')
            .replace(/&amp;|&#038;/g, '&')
            .trim() || slug;
        channelPages.set(slug, { slug, title: cleanTitle, link: p.link });
      }
    } catch {
      // Ignore transient WP API failure
    }
  }

  if (channelPages.size === 0) return [];

  const pageEntries = [...channelPages.values()].sort((a, b) => {
    const na = Number(a.slug.match(/\d+/)?.[0] || 999);
    const nb = Number(b.slug.match(/\d+/)?.[0] || 999);
    if (na !== nb) return na - nb;
    return a.slug.localeCompare(b.slug);
  });

  const results: DiscoveredSportChannel[] = [];

  // Process channel pages in small concurrent batches
  const concurrency = 4;
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, pageEntries.length) }, async () => {
      while (cursor < pageEntries.length) {
        const entry = pageEntries[cursor++];
        if (!entry) continue;

        const rawStreams = await extractM3u8StreamsFromPlayerTree(entry.link, rootOrigin, 0, new Set());
        const uniqueStreams: DiscoveredSportStream[] = [];
        const seenUrl = new Set<string>();
        for (const s of rawStreams) {
          if (!seenUrl.has(s.url)) {
            seenUrl.add(s.url);
            uniqueStreams.push(s);
          }
        }
        if (uniqueStreams.length === 0) continue;

        // Verify each extracted stream actually serves a live #EXTM3U playlist AND playable media segment
        const verifiedStreams: DiscoveredSportStream[] = [];
        for (const candidate of uniqueStreams) {
          try {
            await assertPublicHttpUrl(candidate.url);
            const pr = await fetch(candidate.url, {
              redirect: 'follow',
              signal: AbortSignal.timeout(5000),
              headers: {
                'User-Agent': YOUTUBE_BROWSER_UA,
                Referer: candidate.referer,
                Origin: new URL(candidate.referer).origin,
              },
            });
            if (!pr.ok) continue;
            const playlistText = await pr.text();
            if (!playlistText.trimStart().includes('#EXTM3U')) continue;

            const mediaLine = playlistText
              .split(/\r?\n/)
              .map((l) => l.trim())
              .find((l) => l && !l.startsWith('#'));
            if (!mediaLine) continue;

            const segUrl = new URL(mediaLine, pr.url || candidate.url).toString();
            await assertPublicHttpUrl(segUrl);
            const sr = await fetch(segUrl, {
              redirect: 'follow',
              signal: AbortSignal.timeout(5000),
              headers: {
                'User-Agent': YOUTUBE_BROWSER_UA,
                Referer: candidate.referer,
                Origin: new URL(candidate.referer).origin,
              },
            });
            await sr.body?.cancel().catch(() => {});
            if (sr.ok) {
              verifiedStreams.push(candidate);
            }
          } catch {
            // Skip broken/timed-out mirror
          }
        }

        if (verifiedStreams.length === 0) continue;

        const beinNum = entry.slug.match(/^bein[-_]?(\d+)$/i)?.[1];
        const displayName = beinNum ? `beIN Sports ${beinNum}` : entry.title;
        const altNames = beinNum
          ? [entry.slug, `beIN ${beinNum}`, `beIN Sports HD ${beinNum}`, `بي ان سبورت ${beinNum}`, 'koorarena']
          : [entry.slug, entry.title, 'koorarena'];

        results.push({
          slug: entry.slug,
          name: displayName,
          altNames,
          website: entry.link,
          streams: verifiedStreams,
        });
      }
    }),
  );

  results.sort((a, b) => {
    const na = Number(a.slug.match(/\d+/)?.[0] || 999);
    const nb = Number(b.slug.match(/\d+/)?.[0] || 999);
    if (na !== nb) return na - nb;
    return a.slug.localeCompare(b.slug);
  });

  return results;
}

async function loadCatalog(force = false): Promise<CatalogStore> {
  if (!force && cachedCatalog && Date.now() - cachedCatalog.loadedAt < CACHE_TTL_MS) {
    return cachedCatalog;
  }
  if (inflightLoad) {
    return inflightLoad;
  }

  inflightLoad = (async () => {
    await ensureHealthCacheLoaded();
    const [rawCountries, rawCategories, rawChannels, rawStreams, rawLogos, sportSiteChannels] =
      await Promise.all([
        fetch(`${IPTV_API_BASE}/countries.json`).then((r) => r.json()) as Promise<RawCountry[]>,
        fetch(`${IPTV_API_BASE}/categories.json`).then((r) => r.json()) as Promise<RawCategory[]>,
        fetch(`${IPTV_API_BASE}/channels.json`).then((r) => r.json()) as Promise<RawChannel[]>,
        fetch(`${IPTV_API_BASE}/streams.json`).then((r) => r.json()) as Promise<RawStream[]>,
        fetch(`${IPTV_API_BASE}/logos.json`).then((r) => r.json()) as Promise<RawLogo[]>,
        discoverKoorarenaSportChannels().catch(() => [] as DiscoveredSportChannel[]),
      ]);

    const countryMap = new Map<string, RawCountry>();
    for (const c of rawCountries) {
      countryMap.set(c.code.toUpperCase(), c);
    }

    const categoryMap = new Map<string, RawCategory>();
    for (const cat of rawCategories) {
      categoryMap.set(cat.id.toLowerCase(), cat);
    }

    // Prefer in_use + https logos
    const logoMap = new Map<string, { url: string; priority: number }>();
    for (const l of rawLogos) {
      if (!l.channel || !l.url || !isSafeHttpUrl(l.url)) continue;
      const isHttps = l.url.startsWith('https://');
      const priority = (l.in_use ? 2 : 0) + (isHttps ? 1 : 0);
      const existing = logoMap.get(l.channel);
      if (!existing || priority > existing.priority) {
        logoMap.set(l.channel, { url: l.url, priority });
      }
    }

    // Group valid streams by channel id
    const streamsByChannel = new Map<string, StreamSource[]>();
    const streamUrlById = new Map<string, string>();
    const streamRefererById = new Map<string, string>();
    let totalStreams = 0;

    for (let i = 0; i < rawStreams.length; i++) {
      const s = rawStreams[i];
      if (!s.channel || !s.url || !isSafeHttpUrl(s.url)) continue;
      const list = streamsByChannel.get(s.channel) || [];
      const streamId = crypto.createHash('sha1').update(`${s.channel}:${s.url}`).digest('hex').slice(0, 14);

      if (!streamUrlById.has(streamId)) {
        streamUrlById.set(streamId, s.url);
      }

      // Deduplicate identical URLs within same channel
      if (!list.some((item) => item.url === s.url)) {
        list.push({
          id: streamId,
          url: s.url,
          quality: s.quality ?? null,
          title: s.title ?? null,
          isHttps: s.url.startsWith('https://'),
          labels: Array.isArray(s.labels) ? s.labels : [],
        });
        totalStreams++;
      }
      streamsByChannel.set(s.channel, list);
    }

    const countryCounts = new Map<string, number>();
    const categoryCounts = new Map<string, number>();
    const channels: TvChannel[] = [];
    const channelById = new Map<string, TvChannel>();
    let arabChannelCount = 0;

    for (const ch of rawChannels) {
      if (ch.closed || ch.is_nsfw) continue;
      const streams = streamsByChannel.get(ch.id);
      if (!streams || streams.length === 0) continue;

      const cats = (ch.categories && ch.categories.length > 0 ? ch.categories : ['general']).map((c) =>
        c.toLowerCase(),
      );
      if (isAdultChannel(ch.name, cats, Boolean(ch.is_nsfw))) continue;
      if (isChristianReligiousChannel(ch, cats)) continue;

      // Add extra verified open-source FAST mirror for beIN SPORTS XTRA
      if (ch.id === 'beINSPORTSXTRA.us') {
        const extraMirror = 'https://amg01334-beinsportsllc-beinxtra-localnow-kcy6r.amagi.tv/playlist.m3u8';
        if (!streams.some((s) => s.url === extraMirror)) {
          const mirrorId = crypto.createHash('sha1').update(`${ch.id}:${extraMirror}`).digest('hex').slice(0, 14);
          streamUrlById.set(mirrorId, extraMirror);
          streams.push({
            id: mirrorId,
            url: extraMirror,
            quality: '1080p',
            title: 'LocalNow FAST Mirror',
            isHttps: true,
            labels: [],
          });
          totalStreams++;
        }
      }

      const hasOpenStream = streams.some((s) => !isStreamGeoBlocked(s));

      // Sort streams: open (non-geo-blocked) first, then HTTPS, then higher resolution
      streams.sort((a, b) => {
        const aGeo = isStreamGeoBlocked(a) ? 1 : 0;
        const bGeo = isStreamGeoBlocked(b) ? 1 : 0;
        if (aGeo !== bGeo) return aGeo - bGeo;
        if (a.isHttps !== b.isHttps) return a.isHttps ? -1 : 1;
        return parseQualityScore(b.quality) - parseQualityScore(a.quality);
      });

      const countryCode = (ch.country || 'INT').toUpperCase();
      const rawCountry = countryMap.get(countryCode);
      const countryNameAr = getCountryNameAr(countryCode, rawCountry?.name || countryCode);
      const countryFlag = rawCountry?.flag || '🌐';

      const contentRating = classifyChannelContent(ch.name, cats);

      for (const cat of cats) {
        categoryCounts.set(cat, (categoryCounts.get(cat) || 0) + 1);
      }
      countryCounts.set(countryCode, (countryCounts.get(countryCode) || 0) + 1);
      if (ARAB_COUNTRY_CODES.has(countryCode)) {
        arabChannelCount++;
      }

      const altNames = Array.isArray(ch.alt_names) ? ch.alt_names : [];
      const item: TvChannel = {
        id: ch.id,
        name: ch.name,
        altNames,
        country: countryCode,
        countryNameAr,
        countryFlag,
        categories: cats,
        logo: logoMap.get(ch.id)?.url ?? null,
        website: ch.website && isSafeHttpUrl(ch.website) ? ch.website : null,
        streams,
        contentRating,
        isGeoRestricted: false,
        hasOpenStream,
        languages: detectChannelLanguages(ch.name, altNames, countryCode, rawCountry),
      };

      channels.push(item);
      channelById.set(item.id, item);
    }

    // Discover official live YouTube beIN Sports channels (multi-language)
    interface DiscoveredYtBein {
      id: string;
      name: string;
      country: string;
      website: string;
      videoId: string;
      logo: string | null;
    }

    const discoveredYtBein: DiscoveredYtBein[] = [];
    const seenYtVideoIds = new Set<string>();

    const youtubeBeinTargets = [
      {
        handle: '@beINSPORTSUSA',
        id: 'beINSPORTSXtra.us.yt',
        name: 'beIN SPORTS XTRA Live (مباشر - إنجليزي)',
        country: 'US',
        website: 'https://www.youtube.com/@beINSPORTSUSA',
      },
      {
        handle: '@beINSPORTSTurkiye',
        id: 'beINSPORTSHaber.tr.yt',
        name: 'beIN SPORTS Haber (مباشر - تركي)',
        country: 'TR',
        website: 'https://www.youtube.com/@beINSPORTSTurkiye',
      },
      {
        handle: '@beINSPORTS',
        id: 'beINSPORTSArabic.qa.yt',
        name: 'beIN SPORTS الإخبارية (مباشر - عربي)',
        country: 'QA',
        website: 'https://www.youtube.com/@beINSPORTS',
      },
      {
        handle: '@beINSPORTSFrance',
        id: 'beINSPORTSFrance.fr.yt',
        name: 'beIN SPORTS France (مباشر - فرنسي)',
        country: 'FR',
        website: 'https://www.youtube.com/@beINSPORTSFrance',
      },
      {
        handle: '@beINSPORTSAsia',
        id: 'beINSPORTSAsia.sg.yt',
        name: 'beIN SPORTS Asia (مباشر - إنجليزي)',
        country: 'SG',
        website: 'https://www.youtube.com/@beINSPORTSAsia',
      },
    ];

    const handleLiveHits = await Promise.all(
      youtubeBeinTargets.map(async (target) => {
        try {
          const r = await fetch(`https://www.youtube.com/${target.handle}/live`, {
            redirect: 'follow',
            signal: AbortSignal.timeout(4500),
            headers: { 'User-Agent': YOUTUBE_BROWSER_UA },
          });
          if (!r.ok) return null;
          const html = await r.text();
          if (!/"isLive":true/.test(html)) return null;
          const vidMatch = html.match(
            /<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})"/,
          );
          const videoId = vidMatch?.[1];
          if (!videoId) return null;
          const avatarMatch = html.match(
            /"avatar":\{"thumbnails":\[\{"url":"(https:\/\/yt3\.googleusercontent\.com\/[^"]+)"/,
          );
          return {
            id: target.id,
            name: target.name,
            country: target.country,
            website: target.website,
            videoId,
            logo: avatarMatch?.[1] || null,
          };
        } catch {
          return null;
        }
      }),
    );

    for (const hit of handleLiveHits) {
      if (hit && !seenYtVideoIds.has(hit.videoId)) {
        seenYtVideoIds.add(hit.videoId);
        discoveredYtBein.push(hit);
      }
    }

    // Also search YouTube Live for official beIN SPORTS live broadcasts (catches channels like beIN SPORTS Haber / Arşiv)
    try {
      const liveSearchRes = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        signal: AbortSignal.timeout(6000),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': YOUTUBE_BROWSER_UA,
          'Accept-Language': 'en-US,en;q=0.9',
        },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB', clientVersion: '2.20240529.01.00', hl: 'en', gl: 'US' } },
          query: 'beIN SPORTS',
          params: 'EgJAAQ==', // Live broadcasts only
        }),
      });
      if (liveSearchRes.ok) {
        const liveData = (await liveSearchRes.json()) as {
          contents?: {
            twoColumnSearchResultsRenderer?: {
              primaryContents?: {
                sectionListRenderer?: {
                  contents?: Array<{
                    itemSectionRenderer?: {
                      contents?: Array<{
                        videoRenderer?: {
                          videoId?: string;
                          title?: { runs?: Array<{ text?: string }> };
                          ownerText?: { runs?: Array<{ text?: string }> };
                          badges?: Array<{ metadataBadgeRenderer?: { label?: string } }>;
                          channelThumbnailSupportedRenderers?: {
                            channelThumbnailWithLinkRenderer?: {
                              thumbnail?: { thumbnails?: Array<{ url?: string }> };
                            };
                          };
                        };
                      }>;
                    };
                  }>;
                };
              };
            };
          };
        };
        const secs =
          liveData.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
        for (const sec of secs) {
          for (const item of sec.itemSectionRenderer?.contents || []) {
            const v = item.videoRenderer;
            if (!v?.videoId || seenYtVideoIds.has(v.videoId)) continue;
            const owner = v.ownerText?.runs?.[0]?.text?.trim() || '';
            const title = (v.title?.runs || []).map((r) => r.text || '').join('').trim();
            const isOfficialOwner = /\bbein\s*sports\b/i.test(owner);
            const isLive = (v.badges || []).some((b) => /live/i.test(b.metadataBadgeRenderer?.label || ''));
            if (!isOfficialOwner || !isLive) continue;

            seenYtVideoIds.add(v.videoId);
            const isTurkish = /türkiye|haber|arşiv|canlı/i.test(`${owner} ${title}`);
            const isFrench = /france/i.test(`${owner} ${title}`);
            const isArabic = /[\u0600-\u06FF]/.test(`${owner} ${title}`);
            const country = isTurkish ? 'TR' : isFrench ? 'FR' : isArabic ? 'QA' : 'US';
            const langTag = isTurkish ? 'تركي' : isFrench ? 'فرنسي' : isArabic ? 'عربي' : 'إنجليزي';
            const logo =
              v.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer?.thumbnail?.thumbnails?.[0]?.url ||
              null;

            discoveredYtBein.push({
              id: `beIN_${v.videoId}.yt`,
              name: `${title.replace(/\s*\|\s*#?beINSPORTS.*$/i, '').slice(0, 48)} (${langTag})`,
              country,
              website: `https://www.youtube.com/watch?v=${encodeURIComponent(v.videoId)}`,
              videoId: v.videoId,
              logo,
            });
          }
        }
      }
    } catch {
      // Ignore transient live search failures
    }

    for (const found of discoveredYtBein) {
      if (channelById.has(found.id)) continue;
      const embedUrl = `https://www.youtube.com/embed/${encodeURIComponent(found.videoId)}?autoplay=1&rel=0`;
      const streamId = crypto.createHash('sha1').update(`${found.id}:${embedUrl}`).digest('hex').slice(0, 14);
      streamUrlById.set(streamId, embedUrl);
      totalStreams++;
      const rawC = countryMap.get(found.country);
      const cats = ['sports'];
      for (const cat of cats) {
        categoryCounts.set(cat, (categoryCounts.get(cat) || 0) + 1);
      }
      countryCounts.set(found.country, (countryCounts.get(found.country) || 0) + 1);
      if (ARAB_COUNTRY_CODES.has(found.country)) arabChannelCount++;

      const ytAltNames = ['beIN Sports', 'YouTube Live'];
      const ytChannel: TvChannel = {
        id: found.id,
        name: found.name,
        altNames: ytAltNames,
        country: found.country,
        countryNameAr: getCountryNameAr(found.country, rawC?.name || found.country),
        countryFlag: rawC?.flag || '🌐',
        categories: cats,
        logo: found.logo,
        website: found.website,
        streams: [
          {
            id: streamId,
            url: embedUrl,
            quality: '1080p',
            title: 'YouTube Live Official',
            isHttps: true,
            labels: [],
          },
        ],
        contentRating: 'general',
        isGeoRestricted: false,
        hasOpenStream: true,
        languages: detectChannelLanguages(found.name, ytAltNames, found.country, rawC),
      };
      channels.push(ytChannel);
      channelById.set(ytChannel.id, ytChannel);
    }

    // Register verified live broadcast streams extracted from koorarena / kooralive under dedicated 'sport' category
    for (const sc of sportSiteChannels) {
      const chId = `koorarena_${sc.slug}.sport`;
      if (channelById.has(chId) || sc.streams.length === 0) continue;

      const sportStreams: StreamSource[] = [];
      for (const s of sc.streams) {
        const streamId = crypto
          .createHash('sha1')
          .update(`${chId}:${s.url}`)
          .digest('hex')
          .slice(0, 14);
        streamUrlById.set(streamId, s.url);
        if (s.referer) {
          streamRefererById.set(streamId, s.referer);
        }
        streamHealthMap.set(getStreamHealthKey(s.url, s.referer), {
          ok: true,
          checkedAt: Date.now(),
        });
        sportStreams.push({
          id: streamId,
          url: s.url,
          quality: s.quality,
          title: s.title,
          isHttps: s.url.startsWith('https://'),
          labels: [],
          referer: s.referer,
        });
        totalStreams++;
      }

      categoryCounts.set('sport', (categoryCounts.get('sport') || 0) + 1);
      countryCounts.set('INT', (countryCounts.get('INT') || 0) + 1);

      const sportChannel: TvChannel = {
        id: chId,
        name: sc.name,
        altNames: sc.altNames,
        country: 'INT',
        countryNameAr: getCountryNameAr('INT', 'International'),
        countryFlag: '⚽',
        categories: ['sport'],
        logo: null,
        website: sc.website,
        streams: sportStreams,
        contentRating: 'general',
        isGeoRestricted: false,
        hasOpenStream: true,
        languages: detectChannelLanguages(sc.name, sc.altNames, 'INT', undefined, true),
      };
      channels.push(sportChannel);
      channelById.set(sportChannel.id, sportChannel);
    }

    // Sort channels: Arab countries & news/general first, or alphabetical with HTTPS & logos prioritized
    channels.sort((a, b) => {
      const aHasLogo = a.logo ? 1 : 0;
      const bHasLogo = b.logo ? 1 : 0;
      if (aHasLogo !== bHasLogo) return bHasLogo - aHasLogo;
      const aHttps = a.streams[0]?.isHttps ? 1 : 0;
      const bHttps = b.streams[0]?.isHttps ? 1 : 0;
      if (aHttps !== bHttps) return bHttps - aHttps;
      return a.name.localeCompare(b.name, 'ar');
    });

    const countries: TvCountry[] = [];
    for (const [code, count] of countryCounts.entries()) {
      const rawC = countryMap.get(code);
      countries.push({
        code,
        nameEn: rawC?.name || code,
        nameAr: getCountryNameAr(code, rawC?.name || code),
        flag: rawC?.flag || '🌐',
        continent: getContinentForCountry(code),
        channelCount: count,
        isArab: ARAB_COUNTRY_CODES.has(code),
      });
    }
    countries.sort((a, b) => b.channelCount - a.channelCount);

    const continents = buildContinentsMeta(countries);
    const arabRegions = buildArabRegionsMeta(countries);
    const languages = buildLanguagesMeta(channels);
    const categories = buildPackageCategories(channels);

    const store: CatalogStore = {
      channels,
      channelById,
      streamUrlById,
      streamRefererById,
      countryMap,
      categoryMap,
      meta: {
        continents,
        arabRegions,
        languages,
        countries,
        categories,
        totalChannels: channels.length,
        totalStreams,
        arabChannelCount,
        updatedAt: new Date().toISOString(),
      },
      loadedAt: Date.now(),
    };

    // Force-verify priority broadcast category streams so every listed channel has a confirmed working stream
    const priorityCategorySet = new Set(PRIORITY_CATEGORY_ORDER);
    const priorityTargets: VerifyStreamTarget[] = channels
      .filter((ch) => ch.categories.some((cat) => priorityCategorySet.has(cat)))
      .flatMap((ch) => ch.streams.map((s) => ({ url: s.url, referer: s.referer })));
    if (priorityTargets.length > 0) {
      await verifyUrlsConcurrently(priorityTargets, 5, true);
    }

    // Immediately strip any streams already known dead from disk cache or initial verification
    pruneDeadFromStore(store);
    cachedCatalog = store;
    startBackgroundVerification(store);
    return store;
  })().finally(() => {
    inflightLoad = null;
  });

  return inflightLoad;
}

// --- SSRF Protection Helpers ---
function isBlockedIp(ip: string): boolean {
  let normalized = ip.trim().toLowerCase();
  if (normalized.startsWith('::ffff:')) {
    normalized = normalized.slice(7);
  }

  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (version === 6) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // fc00::/7 ULA
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    return false;
  }

  return true;
}

async function assertPublicHttpUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Unsupported URL scheme');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Blocked hostname');
  }

  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      throw new Error('Blocked IP address');
    }
    return parsed;
  }

  const records = await dns.lookup(hostname, { all: true });
  if (!records.length) {
    throw new Error('DNS lookup returned no addresses');
  }
  for (const record of records) {
    if (isBlockedIp(record.address)) {
      throw new Error('Resolved IP is private or reserved');
    }
  }
  return parsed;
}

function signProxyUrl(targetUrl: string, referer?: string | null): string {
  const payload = referer ? JSON.stringify({ u: targetUrl, r: referer }) : targetUrl;
  const encoded = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', HMAC_SECRET).update(encoded).digest('base64url');
  return `/api/stream-proxy?u=${encoded}&sig=${sig}`;
}

function verifySignedProxyUrl(
  encoded: string,
  sig: string,
): { url: string; referer: string | null } | null {
  if (!encoded || !sig || encoded.length > 4096 || sig.length > 128) return null;
  const expected = crypto.createHmac('sha256', HMAC_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
    if (decoded.startsWith('{')) {
      const parsed = JSON.parse(decoded) as { u?: unknown; r?: unknown };
      if (typeof parsed.u !== 'string' || !isSafeHttpUrl(parsed.u)) return null;
      const ref = typeof parsed.r === 'string' && isSafeHttpUrl(parsed.r) ? parsed.r : null;
      return { url: parsed.u, referer: ref };
    }
    return isSafeHttpUrl(decoded) ? { url: decoded, referer: null } : null;
  } catch {
    return null;
  }
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  connectTimeoutMs = STREAM_PROXY_TIMEOUT_MS,
  referer?: string | null,
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = initialUrl;
  const safeReferer = referer && isSafeHttpUrl(referer) ? referer : null;
  const refHeaders: Record<string, string> = safeReferer
    ? {
        Referer: safeReferer,
        Origin: new URL(safeReferer).origin,
        'User-Agent': YOUTUBE_BROWSER_UA,
      }
    : {
        'User-Agent': 'Mozilla/5.0 (compatible; WorldTVDirectory/1.0)',
      };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await assertPublicHttpUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), connectTimeoutMs);
    let res: globalThis.Response;
    try {
      res = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          ...refHeaders,
          Accept: '*/*',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return { response: res, finalUrl: safeUrl.toString() };
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }

    return { response: res, finalUrl: safeUrl.toString() };
  }
  throw new Error('Too many redirects');
}

function rewriteM3u8Playlist(playlistText: string, baseUrl: string, referer?: string | null): string {
  const lines = playlistText.split(/\r?\n/);
  const out: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }

    if (trimmed.startsWith('#')) {
      // Rewrite URI="..." attributes inside tags like #EXT-X-KEY or #EXT-X-MEDIA
      const rewrittenTag = line.replace(/URI="([^"]+)"/g, (_match, rawUri: string) => {
        try {
          const abs = new URL(rawUri, baseUrl).toString();
          if (!isSafeHttpUrl(abs)) return `URI="${rawUri}"`;
          return `URI="${signProxyUrl(abs, referer)}"`;
        } catch {
          return `URI="${rawUri}"`;
        }
      });
      out.push(rewrittenTag);
      continue;
    }

    try {
      const abs = new URL(trimmed, baseUrl).toString();
      if (isSafeHttpUrl(abs)) {
        out.push(signProxyUrl(abs, referer));
      } else {
        out.push(line);
      }
    } catch {
      out.push(line);
    }
  }

  return out.join('\n');
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Warm catalog cache on startup without blocking server listen
  loadCatalog().catch((err) => {
    console.error('Initial catalog warm-up failed:', err instanceof Error ? err.message : err);
  });

  app.get('/api/meta', async (_req: Request, res: Response) => {
    try {
      const store = await loadCatalog();
      res.json(store.meta);
    } catch (err) {
      console.error('Error loading metadata:', err);
      res.status(502).json({ error: 'تعذر تحميل قائمة القنوات من المصدر.' });
    }
  });

  app.get('/api/channels', async (req: Request, res: Response) => {
    try {
      const store = await loadCatalog();
      const countryParam = typeof req.query.country === 'string' ? req.query.country.trim().toUpperCase() : 'ALL';
      const categoryParam = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'all';
      const langParam = typeof req.query.lang === 'string' ? req.query.lang.trim().toLowerCase() : 'all';
      const qParam = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100).toLowerCase() : '';
      const idsParam = typeof req.query.ids === 'string' ? req.query.ids.trim().slice(0, 4000) : '';
      const hdOnly = req.query.hdOnly === 'true';
      const httpsOnly = req.query.httpsOnly === 'true';
      const stableOnly = req.query.stableOnly === 'true';
      const ratingParam = typeof req.query.contentRating === 'string' ? req.query.contentRating.trim() : 'all';
      const pageRaw = Number(req.query.page || 1);
      const limitRaw = Number(req.query.limit || 48);
      const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.floor(limitRaw), 1), 100) : 48;

      const filterChannels = (channels: TvChannel[]): TvChannel[] => {
        let list = channels;
        if (idsParam) {
          const idSet = new Set(idsParam.split(',').map((s) => s.trim()).filter(Boolean));
          list = list.filter((ch) => idSet.has(ch.id));
        }

        if (ratingParam === 'movies_clips') {
          list = list.filter((ch) => ch.contentRating === 'movies_clips');
        }

        if (countryParam && countryParam !== 'ALL') {
          const arabRegionSet = getArabRegionCodes(countryParam);
          if (countryParam === 'ARAB') {
            list = list.filter((ch) => ARAB_COUNTRY_CODES.has(ch.country));
          } else if (arabRegionSet) {
            list = list.filter((ch) => arabRegionSet.has(ch.country));
          } else if (countryParam.startsWith('CONT_')) {
            list = list.filter((ch) => getContinentForCountry(ch.country) === countryParam);
          } else {
            list = list.filter((ch) => ch.country === countryParam);
          }
        }

        if (categoryParam && categoryParam !== 'all') {
          const pkgSources = PACKAGE_SOURCE_MAP.get(categoryParam);
          if (pkgSources) {
            list = list.filter((ch) => ch.categories.some((cat) => pkgSources.has(cat.toLowerCase())));
          } else {
            list = list.filter((ch) => ch.categories.includes(categoryParam));
          }
        }

        if (langParam && langParam !== 'all') {
          list = list.filter((ch) => ch.languages?.includes(langParam));
        }

        if (httpsOnly) {
          list = list.filter((ch) => ch.streams.some((s) => s.isHttps));
        }

        if (hdOnly) {
          list = list.filter((ch) =>
            ch.streams.some((s) => {
              const score = parseQualityScore(s.quality);
              return score >= 720;
            }),
          );
        }

        if (stableOnly) {
          const verifiedList = list.filter((ch) =>
            ch.streams.some((s) => isHealthFresh(s.url, s.referer)?.ok && s.isHttps),
          );
          if (verifiedList.length > 0) {
            list = verifiedList;
          } else {
            list = list.filter((ch) => ch.streams.some((s) => s.isHttps) && Boolean(ch.logo));
          }
        }

        if (qParam) {
          list = list.filter((ch) => {
            if (ch.name.toLowerCase().includes(qParam)) return true;
            if (ch.countryNameAr.toLowerCase().includes(qParam)) return true;
            return ch.altNames.some((alt) => alt.toLowerCase().includes(qParam));
          });
        }

        return list;
      };

      let filtered = filterChannels(store.channels);

      // Verify candidate channels around the requested page so dead links are pruned before display
      for (let pass = 0; pass < 2; pass++) {
        const windowStart = Math.max(0, (page - 1) * limit);
        const candidates = filtered.slice(windowStart, windowStart + limit + 20);
        const uncheckedUrls: VerifyStreamTarget[] = [];
        for (const ch of candidates) {
          for (const s of ch.streams) {
            if (!isHealthFresh(s.url, s.referer)) {
              uncheckedUrls.push({ url: s.url, referer: s.referer });
            }
          }
        }
        if (uncheckedUrls.length === 0) break;

        await verifyUrlsConcurrently(uncheckedUrls.slice(0, 75), 25);
        pruneDeadFromStore(store);
        filtered = filterChannels(store.channels);

        // Stop early if the current page already has full verified items
        const pageSlice = filtered.slice(windowStart, windowStart + limit);
        const allPageSliceVerified = pageSlice.every((ch) =>
          ch.streams.some((s) => isHealthFresh(s.url, s.referer)?.ok),
        );
        if (pageSlice.length >= limit && allPageSliceVerified) break;
      }

      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage = Math.min(page, totalPages);
      const start = (safePage - 1) * limit;
      const items = filtered.slice(start, start + limit);

      const payload: ChannelsResponse = {
        items,
        total,
        page: safePage,
        totalPages,
      };
      res.json(payload);
    } catch (err) {
      console.error('Error querying channels:', err);
      res.status(502).json({ error: 'حدث خطأ أثناء تصفية القنوات.' });
    }
  });

  app.get('/api/channels/random', async (req: Request, res: Response) => {
    try {
      const store = await loadCatalog();
      const countryParam = typeof req.query.country === 'string' ? req.query.country.trim().toUpperCase() : 'ALL';
      const categoryParam = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'all';
      const langParam = typeof req.query.lang === 'string' ? req.query.lang.trim().toLowerCase() : 'all';
      const ratingParam = typeof req.query.contentRating === 'string' ? req.query.contentRating.trim() : 'all';

      const getPool = () => {
        let list = store.channels;
        const arabRegionSet = getArabRegionCodes(countryParam);
        if (countryParam === 'ARAB') {
          list = list.filter((ch) => ARAB_COUNTRY_CODES.has(ch.country));
        } else if (arabRegionSet) {
          list = list.filter((ch) => arabRegionSet.has(ch.country));
        } else if (countryParam.startsWith('CONT_')) {
          list = list.filter((ch) => getContinentForCountry(ch.country) === countryParam);
        } else if (countryParam && countryParam !== 'ALL') {
          list = list.filter((ch) => ch.country === countryParam);
        }
        if (categoryParam && categoryParam !== 'all') {
          const pkgSources = PACKAGE_SOURCE_MAP.get(categoryParam);
          if (pkgSources) {
            list = list.filter((ch) => ch.categories.some((cat) => pkgSources.has(cat.toLowerCase())));
          } else {
            list = list.filter((ch) => ch.categories.includes(categoryParam));
          }
        }
        if (langParam && langParam !== 'all') {
          list = list.filter((ch) => ch.languages?.includes(langParam));
        }
        if (ratingParam === 'movies_clips') {
          list = list.filter((ch) => ch.contentRating === 'movies_clips');
        }
        return list.length > 0 ? list : store.channels;
      };

      let pool = getPool();
      const verifiedWorking = pool.filter((ch) =>
        ch.streams.some((s) => isHealthFresh(s.url, s.referer)?.ok),
      );

      let pick: TvChannel | null = null;
      if (verifiedWorking.length > 0) {
        pick = verifiedWorking[Math.floor(Math.random() * verifiedWorking.length)];
      } else {
        // Sample up to 12 random candidates and verify their streams in parallel
        const sampled: TvChannel[] = [];
        for (let i = 0; i < Math.min(12, pool.length); i++) {
          sampled.push(pool[Math.floor(Math.random() * pool.length)]);
        }
        const urls = sampled.flatMap((ch) => ch.streams.map((s) => ({ url: s.url, referer: s.referer })));
        await verifyUrlsConcurrently(urls, 24);
        pruneDeadFromStore(store);

        pool = getPool();
        const freshWorking = pool.filter((ch) =>
          ch.streams.some((s) => isHealthFresh(s.url, s.referer)?.ok),
        );
        pick =
          freshWorking.length > 0
            ? freshWorking[Math.floor(Math.random() * freshWorking.length)]
            : pool[Math.floor(Math.random() * pool.length)] || null;
      }

      if (!pick) {
        res.status(404).json({ error: 'لا توجد قنوات متاحة.' });
        return;
      }
      res.json(pick);
    } catch (err) {
      console.error('Error picking random channel:', err);
      res.status(502).json({ error: 'تعذر اختيار قناة عشوائية.' });
    }
  });

  app.get('/api/channels/:id', async (req: Request, res: Response) => {
    try {
      const store = await loadCatalog();
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!id) {
        res.status(400).json({ error: 'معرف القناة غير صالح.' });
        return;
      }
      const channel = store.channelById.get(id);
      if (!channel) {
        res.status(404).json({ error: 'القناة غير متوفرة حالياً في قائمة القنوات.' });
        return;
      }
      res.json(channel);
    } catch (err) {
      console.error('Error fetching channel by id:', err);
      res.status(502).json({ error: 'تعذر تحميل بيانات القناة.' });
    }
  });

  app.post('/api/channels/:id/prune-stream', async (req: Request, res: Response) => {
    try {
      const store = await loadCatalog();
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      const streamId = typeof req.body?.streamId === 'string' ? req.body.streamId.trim() : '';
      const playbackFailed = Boolean(req.body?.playbackFailed);

      if (!id) {
        res.status(400).json({ error: 'معرف القناة غير صالح.' });
        return;
      }

      const channel = store.channelById.get(id);
      if (!channel) {
        res.json({ removedChannel: true, totalChannels: store.meta.totalChannels });
        return;
      }

      if (streamId) {
        const failedStream = channel.streams.find((s) => s.id === streamId);
        const url = failedStream?.url || store.streamUrlById.get(streamId);
        const ref = failedStream?.referer || store.streamRefererById.get(streamId) || null;
        if (url && playbackFailed) {
          streamHealthMap.set(getStreamHealthKey(url, ref), { ok: false, checkedAt: Date.now() });
        }
      }

      // Verify any remaining streams on this channel before returning status
      const remainingUrls = channel.streams
        .filter((s) => s.id !== streamId)
        .map((s) => ({ url: s.url, referer: s.referer }));
      if (remainingUrls.length > 0) {
        await verifyUrlsConcurrently(remainingUrls, 8);
      }

      pruneDeadFromStore(store);
      scheduleHealthCacheSave();

      const updated = store.channelById.get(id);
      if (!updated) {
        res.json({ removedChannel: true, totalChannels: store.meta.totalChannels });
        return;
      }
      res.json({
        removedChannel: false,
        channel: updated,
        totalChannels: store.meta.totalChannels,
      });
    } catch (err) {
      console.error('Error pruning broken stream:', err);
      res.status(500).json({ error: 'تعذر فحص وحذف الرابط المعطل.' });
    }
  });

  app.post('/api/catalog/refresh', async (_req: Request, res: Response) => {
    const now = Date.now();
    if (now - lastManualRefreshAt < REFRESH_COOLDOWN_MS && cachedCatalog) {
      res.json(cachedCatalog.meta);
      return;
    }
    try {
      lastManualRefreshAt = now;
      streamHealthMap.clear();
      const store = await loadCatalog(true);
      res.json(store.meta);
    } catch (err) {
      console.error('Error refreshing catalog:', err);
      res.status(502).json({ error: 'تعذر تحديث قائمة القنوات.' });
    }
  });

  // YouTube Full-Length Movies (Arabic, American, French, Italian) — 60 per category, sorted newest to oldest
  type YoutubeMovieLang = 'arabic' | 'american' | 'french' | 'italian';
  interface YoutubeCategoryConfig {
    labelAr: string;
    gl: string;
    searchSuffix: string;
    queries: string[];
  }

  const TARGET_MOVIES_PER_CATEGORY = 60;

  const YOUTUBE_MOVIE_CONFIG: Record<YoutubeMovieLang, YoutubeCategoryConfig> = {
    arabic: {
      labelAr: 'أفلام عربية',
      gl: 'EG',
      searchSuffix: 'فيلم عربي كامل',
      queries: [
        'فيلم عربي كامل بدون حذف',
        'فيلم مصري كامل جودة عالية',
        'افلام عربية جديدة كاملة',
        'افلام مصرية 2024 كاملة',
        'فيلم عربي كوميدي كامل',
        'فيلم عربي اكشن كامل',
        'فيلم عربي درامي كامل',
        'افلام عربية 2025 كاملة',
        'افلام عربية كلاسيكية كاملة',
        'فيلم سوري لبناني كامل',
      ],
    },
    american: {
      labelAr: 'أفلام أمريكية',
      gl: 'US',
      searchSuffix: 'full movie english',
      queries: [
        'full movie english free hollywood action',
        'new action full movie english 2024',
        'new thriller full movie english 2025',
        'comedy thriller full movie english free',
        'hollywood sci fi full movie english',
        'free drama movie full length english',
        'hollywood mystery thriller full movie',
        'classic american movie full length free',
        'western full movie english free',
        'horror full movie english free',
      ],
    },
    french: {
      labelAr: 'أفلام فرنسية',
      gl: 'FR',
      searchSuffix: 'film complet en francais',
      queries: [
        'film complet en francais',
        'film francais 2024 complet',
        'film francais 2025 complet',
        'cinema francais film complet',
        'comedie francaise film complet gratuit',
        'film action complet en francais',
        'film policier thriller complet en francais',
        'film drame complet en francais',
        'film science fiction complet en francais',
        'film d amour complet en francais',
      ],
    },
    italian: {
      labelAr: 'أفلام إيطالية',
      gl: 'IT',
      searchSuffix: 'film completo in italiano',
      queries: [
        'film completo in italiano',
        'film italiano 2024 completo',
        'film italiano 2025 completo',
        'cinema italiano film completo gratis',
        'commedia italiana film completo',
        'film azione completo in italiano',
        'film thriller giallo completo in italiano',
        'film drammatico completo in italiano',
        'film western spaghetti completo italiano',
        'film sentimentale completo in italiano',
      ],
    },
  };

  const youtubeCategoryCache = new Map<string, { items: FreeMovie[]; at: number }>();
  const youtubeInflight = new Map<string, Promise<FreeMovie[]>>();
  let moviesDiskCacheLoaded = false;

  async function ensureMoviesDiskCacheLoaded(): Promise<void> {
    if (moviesDiskCacheLoaded) return;
    moviesDiskCacheLoaded = true;
    try {
      const raw = await fs.readFile(MOVIES_CACHE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, { items: FreeMovie[]; at: number }>;
      const now = Date.now();
      for (const [lang, entry] of Object.entries(parsed)) {
        if (
          entry &&
          Array.isArray(entry.items) &&
          typeof entry.at === 'number' &&
          now - entry.at < MOVIES_CACHE_TTL &&
          entry.items.length >= TARGET_MOVIES_PER_CATEGORY
        ) {
          youtubeCategoryCache.set(lang, entry);
        }
      }
    } catch {
      // Ignore missing or unreadable temp cache
    }
  }

  function saveMoviesDiskCache(): void {
    const out: Record<string, { items: FreeMovie[]; at: number }> = {};
    for (const [lang, entry] of youtubeCategoryCache.entries()) {
      if (entry.items.length > 0) {
        out[lang] = entry;
      }
    }
    fs.writeFile(MOVIES_CACHE_FILE, JSON.stringify(out), 'utf8').catch(() => {});
  }

  function parseYoutubeDurationSeconds(lengthText: string): number {
    const parts = lengthText
      .trim()
      .split(':')
      .map((p) => Number(p));
    if (parts.some((n) => Number.isNaN(n) || n < 0)) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return 0;
  }

  function parseYoutubeViews(viewText: string): number {
    if (!viewText) return 0;
    const cleaned = viewText.replace(/,/g, '').trim();
    const m = cleaned.match(/(\d+(?:\.\d+)?)\s*([KMB])?/i);
    if (!m) return 0;
    const num = Number(m[1]);
    if (Number.isNaN(num)) return 0;
    const unit = (m[2] || '').toUpperCase();
    if (unit === 'B') return Math.round(num * 1_000_000_000);
    if (unit === 'M') return Math.round(num * 1_000_000);
    if (unit === 'K') return Math.round(num * 1_000);
    return Math.round(num);
  }

  function extractMovieYear(title: string): string | null {
    const m = title.match(/\b(19[3-9]\d|20[0-2]\d)\b/);
    return m ? m[1] : null;
  }

  function parsePublishedTimeEn(text: string | undefined): {
    publishedAtMs: number;
    publishedLabelAr: string | null;
  } {
    const now = Date.now();
    if (!text) return { publishedAtMs: 0, publishedLabelAr: null };
    const clean = text.trim().toLowerCase();
    if (clean.includes('just now')) {
      return { publishedAtMs: now, publishedLabelAr: 'منذ لحظات' };
    }
    const match = clean.match(
      /(\d+)\s*(years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/i,
    );
    if (!match) return { publishedAtMs: 0, publishedLabelAr: null };
    const value = Number(match[1]);
    const unit = match[2].toLowerCase();
    const HOUR = 3600 * 1000;
    const DAY = 24 * HOUR;
    const WEEK = 7 * DAY;
    const MONTH = 30 * DAY;
    const YEAR = 365 * DAY;

    if (unit.startsWith('y')) {
      const label = value === 1 ? 'منذ سنة' : value === 2 ? 'منذ سنتين' : value <= 10 ? `منذ ${value} سنوات` : `منذ ${value} سنة`;
      return { publishedAtMs: now - value * YEAR, publishedLabelAr: label };
    }
    if (unit.startsWith('mo')) {
      const label = value === 1 ? 'منذ شهر' : value === 2 ? 'منذ شهرين' : value <= 10 ? `منذ ${value} أشهر` : `منذ ${value} شهراً`;
      return { publishedAtMs: now - value * MONTH, publishedLabelAr: label };
    }
    if (unit.startsWith('w')) {
      const label = value === 1 ? 'منذ أسبوع' : value === 2 ? 'منذ أسبوعين' : value <= 10 ? `منذ ${value} أسابيع` : `منذ ${value} أسبوعاً`;
      return { publishedAtMs: now - value * WEEK, publishedLabelAr: label };
    }
    if (unit.startsWith('d')) {
      const label = value === 1 ? 'منذ يوم' : value === 2 ? 'منذ يومين' : value <= 10 ? `منذ ${value} أيام` : `منذ ${value} يوماً`;
      return { publishedAtMs: now - value * DAY, publishedLabelAr: label };
    }
    if (unit.startsWith('h')) {
      const label = value === 1 ? 'منذ ساعة' : value === 2 ? 'منذ ساعتين' : value <= 10 ? `منذ ${value} ساعات` : `منذ ${value} ساعة`;
      return { publishedAtMs: now - value * HOUR, publishedLabelAr: label };
    }
    return { publishedAtMs: now - value * 60 * 1000, publishedLabelAr: 'منذ دقائق' };
  }

  function compareMoviesNewestFirst(a: FreeMovie, b: FreeMovie): number {
    const aTime = a.publishedAtMs || 0;
    const bTime = b.publishedAtMs || 0;
    if (aTime !== bTime) return bTime - aTime;
    const aYear = a.year ? Number(a.year) : 0;
    const bYear = b.year ? Number(b.year) : 0;
    if (aYear !== bYear) return bYear - aYear;
    return b.downloads - a.downloads;
  }

  const NON_MOVIE_TITLE_PATTERN =
    /\b(trailer|teaser|making of|behind the scenes|reaction|review|gameplay|podcast|livestream|live stream|marathon|compilation)\b|(اعلان|إعلان|برومو|مراجعة|ملخص|بث مباشر)/i;

  interface RawYtVideoRenderer {
    videoId?: string;
    title?: { runs?: Array<{ text?: string }> };
    lengthText?: { simpleText?: string };
    viewCountText?: { simpleText?: string };
    publishedTimeText?: { simpleText?: string };
    ownerText?: { runs?: Array<{ text?: string }> };
    detailedMetadataSnippets?: Array<{
      snippetText?: { runs?: Array<{ text?: string }> };
    }>;
  }

  function parseVideoRendererToMovie(v: RawYtVideoRenderer, genreLabelAr: string): FreeMovie | null {
    if (!v?.videoId || !/^[A-Za-z0-9_-]{11}$/.test(v.videoId)) return null;
    const title = (v.title?.runs || []).map((r) => r.text || '').join('').trim();
    if (!title) return null;
    if (ADULT_PATTERN.test(title) || NON_MOVIE_TITLE_PATTERN.test(title)) return null;

    const durationText = v.lengthText?.simpleText?.trim() || '';
    const durationSeconds = parseYoutubeDurationSeconds(durationText);
    // Full-length movies only (40 minutes to 4 hours)
    if (durationSeconds < 2400 || durationSeconds > 14400) return null;

    const channelName = v.ownerText?.runs?.[0]?.text?.trim() || null;
    const viewText = v.viewCountText?.simpleText || '';
    const snippet = (v.detailedMetadataSnippets?.[0]?.snippetText?.runs || [])
      .map((r) => r.text || '')
      .join('')
      .trim()
      .slice(0, 200);
    const { publishedAtMs, publishedLabelAr } = parsePublishedTimeEn(v.publishedTimeText?.simpleText);

    return {
      id: v.videoId,
      title,
      year: extractMovieYear(title),
      description: snippet || null,
      genre: genreLabelAr,
      poster: `https://i.ytimg.com/vi/${encodeURIComponent(v.videoId)}/hqdefault.jpg`,
      downloads: parseYoutubeViews(viewText),
      durationText: durationText || null,
      channelName,
      publishedAtMs: publishedAtMs || null,
      publishedLabelAr,
    };
  }

  async function searchYoutubeRawMovies(
    query: string,
    gl: string,
    genreLabelAr: string,
    maxPages = 1,
  ): Promise<FreeMovie[]> {
    const results: FreeMovie[] = [];
    let continuationToken: string | null = null;

    for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
      const bodyPayload = continuationToken
        ? {
            context: { client: { clientName: 'WEB', clientVersion: '2.20240529.01.00', hl: 'en', gl } },
            continuation: continuationToken,
          }
        : {
            context: { client: { clientName: 'WEB', clientVersion: '2.20240529.01.00', hl: 'en', gl } },
            query,
            params: 'EgIYAg==', // Duration > 20 minutes
          };

      const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        signal: AbortSignal.timeout(9000),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': YOUTUBE_BROWSER_UA,
          'Accept-Language': 'en-US,en;q=0.9',
        },
        body: JSON.stringify(bodyPayload),
      });
      if (!res.ok) break;

      const data = (await res.json()) as {
        contents?: {
          twoColumnSearchResultsRenderer?: {
            primaryContents?: {
              sectionListRenderer?: {
                contents?: Array<{
                  itemSectionRenderer?: { contents?: Array<{ videoRenderer?: RawYtVideoRenderer }> };
                  continuationItemRenderer?: {
                    continuationEndpoint?: { continuationCommand?: { token?: string } };
                  };
                }>;
              };
            };
          };
        };
        onResponseReceivedCommands?: Array<{
          appendContinuationItemsAction?: {
            continuationItems?: Array<{
              itemSectionRenderer?: { contents?: Array<{ videoRenderer?: RawYtVideoRenderer }> };
              continuationItemRenderer?: {
                continuationEndpoint?: { continuationCommand?: { token?: string } };
              };
            }>;
          };
        }>;
      };

      const sections =
        pageIdx === 0
          ? data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || []
          : data.onResponseReceivedCommands?.[0]?.appendContinuationItemsAction?.continuationItems || [];

      let nextToken: string | null = null;
      for (const sec of sections) {
        if (sec.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token) {
          nextToken = sec.continuationItemRenderer.continuationEndpoint.continuationCommand.token;
        }
        for (const item of sec.itemSectionRenderer?.contents || []) {
          if (!item.videoRenderer) continue;
          const movie = parseVideoRendererToMovie(item.videoRenderer, genreLabelAr);
          if (movie) results.push(movie);
        }
      }

      if (!nextToken) break;
      continuationToken = nextToken;
    }

    return results;
  }

  async function loadYoutubeCategoryMovies(lang: YoutubeMovieLang): Promise<FreeMovie[]> {
    await ensureMoviesDiskCacheLoaded();
    const existing = youtubeCategoryCache.get(lang);
    if (existing && Date.now() - existing.at < MOVIES_CACHE_TTL) {
      return existing.items;
    }

    const inflight = youtubeInflight.get(lang);
    if (inflight) return inflight;

    const task = (async (): Promise<FreeMovie[]> => {
      const cfg = YOUTUBE_MOVIE_CONFIG[lang];
      const dedup = new Map<string, FreeMovie>();

      // Fetch queries gently (concurrency = 2) with up to 2 continuation pages until we have rich pool
      for (let i = 0; i < cfg.queries.length; i += 2) {
        if (dedup.size >= 115) break;
        const pair = cfg.queries.slice(i, i + 2);
        const batches = await Promise.all(
          pair.map((q) => searchYoutubeRawMovies(q, cfg.gl, cfg.labelAr, 2).catch(() => [])),
        );
        for (const list of batches) {
          for (const m of list) {
            if (!dedup.has(m.id)) {
              dedup.set(m.id, m);
            }
          }
        }
      }

      // Sort newest-to-oldest first so we verify the newest movies first
      const candidates = [...dedup.values()].sort(compareMoviesNewestFirst);
      const verified: FreeMovie[] = [];

      for (let i = 0; i < candidates.length && verified.length < TARGET_MOVIES_PER_CATEGORY; i += 12) {
        const chunk = candidates.slice(i, i + 12);
        const flags = await Promise.all(chunk.map((m) => verifyYoutubeEmbeddable(m.id)));
        for (let j = 0; j < chunk.length; j++) {
          if (flags[j]) {
            verified.push(chunk[j]);
            if (verified.length >= TARGET_MOVIES_PER_CATEGORY) break;
          }
        }
      }

      verified.sort(compareMoviesNewestFirst);
      const finalItems = verified.slice(0, TARGET_MOVIES_PER_CATEGORY);

      if (finalItems.length > 0) {
        youtubeCategoryCache.set(lang, { items: finalItems, at: Date.now() });
        saveMoviesDiskCache();
      }
      return finalItems;
    })().finally(() => {
      youtubeInflight.delete(lang);
    });

    youtubeInflight.set(lang, task);
    return task;
  }

  // Pre-warm YouTube movies gently and sequentially in background after server start
  setTimeout(() => {
    (async () => {
      const langs: YoutubeMovieLang[] = ['arabic', 'american', 'french', 'italian'];
      for (const l of langs) {
        await loadYoutubeCategoryMovies(l).catch(() => []);
        await new Promise((r) => setTimeout(r, 400));
      }
    })().catch(() => {});
  }, 2500);

  app.get('/api/movies', async (req: Request, res: Response) => {
    try {
      const genreRaw = typeof req.query.genre === 'string' ? req.query.genre.trim().toLowerCase() : 'all';
      const genre: 'all' | YoutubeMovieLang =
        genreRaw === 'arabic' || genreRaw === 'american' || genreRaw === 'french' || genreRaw === 'italian'
          ? genreRaw
          : 'all';
      const qRaw = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
      const pageRaw = Number(req.query.page || 1);
      const limitRaw = Number(req.query.limit || 60);
      const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.floor(limitRaw), 1), 60) : 60;

      let pool: FreeMovie[] = [];

      if (genre === 'all') {
        const [ar, us, fr, it] = await Promise.all([
          loadYoutubeCategoryMovies('arabic'),
          loadYoutubeCategoryMovies('american'),
          loadYoutubeCategoryMovies('french'),
          loadYoutubeCategoryMovies('italian'),
        ]);
        const seen = new Set<string>();
        for (const list of [ar, us, fr, it]) {
          for (const item of list) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              pool.push(item);
            }
          }
        }
        pool.sort(compareMoviesNewestFirst);
      } else {
        pool = await loadYoutubeCategoryMovies(genre);
      }

      if (qRaw) {
        const lowerQ = qRaw.toLowerCase();
        const filteredLocal = pool.filter(
          (m) =>
            m.title.toLowerCase().includes(lowerQ) ||
            (m.channelName && m.channelName.toLowerCase().includes(lowerQ)) ||
            m.genre.toLowerCase().includes(lowerQ),
        );

        if (filteredLocal.length >= 6) {
          pool = filteredLocal;
        } else {
          const targetLang: YoutubeMovieLang = genre === 'all' ? 'arabic' : genre;
          const cfg = YOUTUBE_MOVIE_CONFIG[targetLang];
          const liveMatches = await searchYoutubeRawMovies(
            `${qRaw} ${cfg.searchSuffix}`,
            cfg.gl,
            genre === 'all' ? 'أفلام يوتيوب' : cfg.labelAr,
            1,
          );
          const verifiedLive: FreeMovie[] = [];
          const checks = await Promise.all(
            liveMatches.slice(0, 16).map((m) => verifyYoutubeEmbeddable(m.id)),
          );
          for (let i = 0; i < checks.length; i++) {
            if (checks[i]) verifiedLive.push(liveMatches[i]);
          }
          const combinedMap = new Map<string, FreeMovie>();
          for (const m of [...filteredLocal, ...verifiedLive]) {
            if (!combinedMap.has(m.id)) combinedMap.set(m.id, m);
          }
          pool = [...combinedMap.values()].sort(compareMoviesNewestFirst);
        }
      }

      const total = pool.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage = Math.min(page, totalPages);
      const start = (safePage - 1) * limit;
      const items = pool.slice(start, start + limit);

      const payload: MoviesResponse = {
        items,
        total,
        page: safePage,
        totalPages,
      };
      res.json(payload);
    } catch (err) {
      console.error('Error fetching YouTube movies:', err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'تعذر تحميل أفلام يوتيوب حالياً.' });
    }
  });

  app.get('/api/movies/:id/stream', async (req: Request, res: Response) => {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
        res.status(400).json({ error: 'معرف فيلم يوتيوب غير صالح.' });
        return;
      }

      const embeddable = await verifyYoutubeEmbeddable(id);
      if (!embeddable) {
        // Remove unplayable entry from category caches
        for (const [k, entry] of youtubeCategoryCache.entries()) {
          entry.items = entry.items.filter((m) => m.id !== id);
          youtubeCategoryCache.set(k, entry);
        }
        res.status(404).json({ error: 'هذا الفيلم غير متاح للتشغيل المدمج حالياً على يوتيوب.' });
        return;
      }

      const info: MovieStreamInfo = {
        id,
        streamUrl: `https://www.youtube.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`,
        durationSeconds: null,
        quality: 'YouTube',
      };
      res.json(info);
    } catch (err) {
      console.error('Error resolving YouTube movie:', err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'تعذر تجهيز تشغيل الفيلم.' });
    }
  });

  // --- Live Football Match Schedule (Top 5 European + Egyptian + CAF CL + UEFA CL) in Mecca Time (Asia/Riyadh) ---
  interface TargetLeagueConfig {
    id: string;
    nameAr: string;
    countryAr: string;
    espnSlug: string | null;
    matchTitles: string[];
  }

  const TARGET_MATCH_LEAGUES: TargetLeagueConfig[] = [
    {
      id: 'eng',
      nameAr: 'الدوري الإنجليزي الممتاز',
      countryAr: 'إنجلترا',
      espnSlug: 'eng.1',
      matchTitles: ['الدوري الإنجليزي'],
    },
    {
      id: 'esp',
      nameAr: 'الدوري الإسباني',
      countryAr: 'إسبانيا',
      espnSlug: 'esp.1',
      matchTitles: ['الدوري الإسباني'],
    },
    {
      id: 'ita',
      nameAr: 'الدوري الإيطالي',
      countryAr: 'إيطاليا',
      espnSlug: 'ita.1',
      matchTitles: ['الدوري الإيطالي'],
    },
    {
      id: 'ger',
      nameAr: 'الدوري الألماني',
      countryAr: 'ألمانيا',
      espnSlug: 'ger.1',
      matchTitles: ['الدوري الألماني'],
    },
    {
      id: 'fra',
      nameAr: 'الدوري الفرنسي',
      countryAr: 'فرنسا',
      espnSlug: 'fra.1',
      matchTitles: ['الدوري الفرنسي'],
    },
    {
      id: 'egy',
      nameAr: 'الدوري المصري الممتاز',
      countryAr: 'مصر',
      espnSlug: null,
      matchTitles: ['الدوري المصري'],
    },
    {
      id: 'caf_cl',
      nameAr: 'دوري أبطال أفريقيا',
      countryAr: 'أفريقيا',
      espnSlug: 'caf.champions',
      matchTitles: ['دوري أبطال أفريقيا', 'دوري أبطال إفريقيا'],
    },
    {
      id: 'caf_confed',
      nameAr: 'كأس الكونفدرالية الإفريقية',
      countryAr: 'أفريقيا',
      espnSlug: 'caf.confed',
      matchTitles: [
        'كاس الكونفدراليه',
        'الكونفدراليه الافريقيه',
        'الكونفيدراليه الافريقيه',
        'الكونفدراليه',
        'الكونفيدراليه',
      ],
    },
    {
      id: 'uefa_cl',
      nameAr: 'دوري أبطال أوروبا',
      countryAr: 'أوروبا',
      espnSlug: 'uefa.champions',
      matchTitles: ['دوري أبطال أوروبا'],
    },
  ];

  const MATCHES_CACHE_TTL_MS = 25 * 1000;
  const yallakoraDayCache = new Map<string, { matches: FootballMatch[]; at: number }>();

  function getPartsInTz(date: Date, timeZone: string) {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const map: Record<string, string> = {};
    for (const part of fmt.formatToParts(date)) {
      if (part.type !== 'literal') map[part.type] = part.value;
    }
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      hour: Number(map.hour),
      minute: Number(map.minute),
      second: Number(map.second),
      dateStr: `${map.year}-${map.month}-${map.day}`,
      timeStr: `${map.hour}:${map.minute}`,
      timeSecStr: `${map.hour}:${map.minute}:${map.second}`,
    };
  }

  function cairoDateTimeToUtcMs(year: number, month: number, day: number, hour: number, minute: number): number {
    const approxUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
    const cairoSeen = getPartsInTz(new Date(approxUtc), 'Africa/Cairo');
    const cairoAsUtc = Date.UTC(cairoSeen.year, cairoSeen.month - 1, cairoSeen.day, cairoSeen.hour, cairoSeen.minute, 0);
    const offsetMs = cairoAsUtc - approxUtc;
    return approxUtc - offsetMs;
  }

  function formatUtcMsInMecca(utcMs: number): {
    meccaDate: string;
    meccaTime: string;
    meccaTime12Ar: string;
  } {
    const p = getPartsInTz(new Date(utcMs), 'Asia/Riyadh');
    const h24 = p.hour;
    const period = h24 >= 12 ? 'م' : 'ص';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    const h12Str = String(h12).padStart(2, '0');
    const minStr = String(p.minute).padStart(2, '0');
    return {
      meccaDate: p.dateStr,
      meccaTime: p.timeStr,
      meccaTime12Ar: `${h12Str}:${minStr} ${period}`,
    };
  }

  function shiftIsoDate(isoDate: string, deltaDays: number): string {
    const [y, m, d] = isoDate.split('-').map(Number);
    const ms = Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0);
    const dt = new Date(ms);
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  }

  function decodeHtmlEntities(str: string): string {
    return str
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .trim();
  }

  function normalizeLogoUrl(raw: string | undefined): string | null {
    if (!raw) return null;
    const cleaned = decodeHtmlEntities(raw).replace(/\\/g, '/').trim();
    if (!isSafeHttpUrl(cleaned)) return null;
    if (cleaned.includes('YK-Generic-team-logo')) return null;
    return cleaned;
  }

  function normalizeArabicMatchTitle(raw: string): string {
    return raw
      .replace(/[\u064B-\u065F]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matchTournamentConfig(rawTitle: string): TargetLeagueConfig | null {
    const normalized = normalizeArabicMatchTitle(rawTitle);
    for (const cfg of TARGET_MATCH_LEAGUES) {
      if (cfg.matchTitles.some((t) => normalized.includes(normalizeArabicMatchTitle(t)))) {
        return cfg;
      }
    }
    return null;
  }

  async function fetchYallakoraDay(isoDate: string, force = false): Promise<FootballMatch[]> {
    const cached = yallakoraDayCache.get(isoDate);
    if (!force && cached && Date.now() - cached.at < MATCHES_CACHE_TTL_MS) {
      return cached.matches;
    }

    const [year, month, day] = isoDate.split('-').map(Number);
    const ykDate = `${month}/${day}/${year}`;
    const url = `https://www.yallakora.com/Match-Center?date=${ykDate}`;

    const res = await fetch(url, {
      signal: AbortSignal.timeout(8500),
      headers: {
        'User-Agent': YOUTUBE_BROWSER_UA,
        'Accept-Language': 'ar,en;q=0.8',
      },
    });
    if (!res.ok) {
      throw new Error(`Yallakora HTTP ${res.status}`);
    }

    const html = await res.text();
    const cards = html.split(/<div[^>]*class="[^"]*matchCard[^"]*"[^>]*>/).slice(1);
    const parsed: FootballMatch[] = [];

    for (const card of cards) {
      const tourTitleRaw = card.match(/<div class="title">[\s\S]*?<h2[^>]*>([\s\S]*?)<\/h2>/)?.[1];
      if (!tourTitleRaw) continue;
      const tourTitle = decodeHtmlEntities(tourTitleRaw.replace(/<[^>]+>/g, ''));
      const cfg = matchTournamentConfig(tourTitle);
      if (!cfg) continue;

      const leagueLogo = normalizeLogoUrl(
        card.match(/<div class="title">[\s\S]*?<img[^>]*src="([^"]+)"/)?.[1],
      );

      const itemRegex = /<div[^>]*class="item\s+(now|future|finish)[^"]*"[^>]*>([\s\S]*?)(?=<div[^>]*class="item\s+(?:now|future|finish)|<\/div>\s*<\/div>\s*(?:<div[^>]*class="[^"]*matchCard|<section|$))/g;
      const itemChunks = card.split(/<div(?=[^>]*class="item\s+(?:now|future|finish)[^"]*")/);
      void itemRegex;

      for (let i = 1; i < itemChunks.length; i++) {
        const block = itemChunks[i];
        const tagHeader = block.slice(0, block.indexOf('>'));
        const stateToken = tagHeader.match(/\b(now|future|finish)\b/)?.[1] || 'future';
        const matchIdAttr = tagHeader.match(/liveScoreMatchId="([^"]+)"/)?.[1];

        const teamA = decodeHtmlEntities(
          block.match(/class="teams teamA"[\s\S]*?<p>([\s\S]*?)<\/p>/)?.[1]?.replace(/<[^>]+>/g, '') || '',
        );
        const teamB = decodeHtmlEntities(
          block.match(/class="teams teamB"[\s\S]*?<p>([\s\S]*?)<\/p>/)?.[1]?.replace(/<[^>]+>/g, '') || '',
        );
        if (!teamA || !teamB) continue;

        const logoA = normalizeLogoUrl(
          block.match(/class="teams teamA"[\s\S]*?<img[^>]*src="([^"]+)"/)?.[1],
        );
        const logoB = normalizeLogoUrl(
          block.match(/class="teams teamB"[\s\S]*?<img[^>]*src="([^"]+)"/)?.[1],
        );

        const scores = [...block.matchAll(/class="score"[^>]*>([\s\S]*?)<\/span>/g)].map((m) =>
          m[1].replace(/<[^>]+>/g, '').trim(),
        );
        const parseScoreVal = (s: string | undefined): number | null => {
          if (!s || s === '-') return null;
          const n = Number(s);
          return Number.isFinite(n) ? n : null;
        };

        const rawTime = block.match(/class="time"[^>]*>([\s\S]*?)<\/span>/)?.[1]?.trim() || '00:00';
        const [hhRaw, mmRaw] = rawTime.split(':').map(Number);
        const hour = Number.isFinite(hhRaw) ? hhRaw : 0;
        const minute = Number.isFinite(mmRaw) ? mmRaw : 0;

        const utcMs = cairoDateTimeToUtcMs(year, month, day, hour, minute);
        const { meccaDate, meccaTime, meccaTime12Ar } = formatUtcMsInMecca(utcMs);

        const statusRaw = decodeHtmlEntities(
          block.match(/class="matchStatus"[^>]*>[\s\S]*?<span>([\s\S]*?)<\/span>/)?.[1]?.replace(/<[^>]+>/g, '') || '',
        );
        const roundRaw = decodeHtmlEntities(
          block.match(/class="date"[^>]*>([\s\S]*?)<\/div>/)?.[1]?.replace(/<[^>]+>/g, '') || '',
        );
        const channelRaw = decodeHtmlEntities(
          block.match(/class="channel[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1]?.replace(/<[^>]+>/g, '') || '',
        );

        let status: MatchState =
          stateToken === 'now' ? 'live' : stateToken === 'finish' ? 'finished' : 'upcoming';
        if (/مؤجل|تأجيل|ملغ/.test(statusRaw)) {
          status = 'postponed';
        }

        const id = matchIdAttr || crypto.createHash('sha1').update(`${cfg.id}:${isoDate}:${teamA}:${teamB}`).digest('hex').slice(0, 12);

        parsed.push({
          id,
          leagueId: cfg.id,
          leagueNameAr: cfg.nameAr,
          leagueLogo,
          round: roundRaw || null,
          status,
          statusText: statusRaw || (status === 'live' ? 'مباشر' : status === 'finished' ? 'انتهت' : 'لم تبدأ'),
          kickoffUtcIso: new Date(utcMs).toISOString(),
          meccaDate,
          meccaTime,
          meccaTime12Ar,
          channel: channelRaw || null,
          home: {
            name: teamA,
            logo: logoA,
            score: parseScoreVal(scores[0]),
          },
          away: {
            name: teamB,
            logo: logoB,
            score: parseScoreVal(scores[1]),
          },
        });
      }
    }

    yallakoraDayCache.set(isoDate, { matches: parsed, at: Date.now() });
    return parsed;
  }

  async function fetchEspnFallbackForDates(meccaDates: string[]): Promise<FootballMatch[]> {
    const dateSet = new Set(meccaDates);
    const out: FootballMatch[] = [];
    const espnLeagues = TARGET_MATCH_LEAGUES.filter((l) => l.espnSlug);
    const compactDates = meccaDates.map((d) => d.replace(/-/g, ''));
    const espnRange =
      compactDates.length > 1
        ? `${compactDates[0]}-${compactDates[compactDates.length - 1]}`
        : compactDates[0];

    await Promise.all(
      espnLeagues.map(async (cfg) => {
        try {
          const res = await fetch(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/${cfg.espnSlug}/scoreboard?dates=${espnRange}`,
            { signal: AbortSignal.timeout(7000) },
          );
          if (!res.ok) return;
          const data = (await res.json()) as {
            leagues?: Array<{ logos?: Array<{ href?: string }> }>;
            events?: Array<{
              id?: string;
              date?: string;
              status?: {
                displayClock?: string;
                type?: { state?: string; shortDetail?: string; completed?: boolean };
              };
              competitions?: Array<{
                broadcasts?: Array<{ names?: string[] }>;
                geoBroadcasts?: Array<{ media?: { shortName?: string } }>;
                competitors?: Array<{
                  homeAway?: string;
                  score?: string;
                  team?: { displayName?: string; shortDisplayName?: string; logo?: string };
                }>;
              }>;
            }>;
          };
          const leagueLogo = data.leagues?.[0]?.logos?.[0]?.href || null;

          for (const ev of data.events || []) {
            if (!ev.id || !ev.date) continue;
            const utcMs = Date.parse(ev.date);
            if (!Number.isFinite(utcMs)) continue;
            const { meccaDate, meccaTime, meccaTime12Ar } = formatUtcMsInMecca(utcMs);
            if (!dateSet.has(meccaDate)) continue;

            const comp = ev.competitions?.[0];
            const homeC = comp?.competitors?.find((c) => c.homeAway === 'home');
            const awayC = comp?.competitors?.find((c) => c.homeAway === 'away');
            if (!homeC?.team || !awayC?.team) continue;

            const rawState = ev.status?.type?.state || 'pre';
            const status: MatchState =
              rawState === 'in' ? 'live' : rawState === 'post' ? 'finished' : 'upcoming';
            const detail = ev.status?.type?.shortDetail || '';
            const statusText =
              status === 'live'
                ? detail || 'مباشر الآن'
                : status === 'finished'
                  ? 'انتهت'
                  : 'لم تبدأ';

            const parseS = (v: string | undefined) => {
              if (status === 'upcoming' || v === undefined) return null;
              const n = Number(v);
              return Number.isFinite(n) ? n : null;
            };

            const espnChannel =
              comp?.broadcasts?.[0]?.names?.[0]?.trim() ||
              comp?.geoBroadcasts?.[0]?.media?.shortName?.trim() ||
              null;

            out.push({
              id: `espn_${ev.id}`,
              leagueId: cfg.id,
              leagueNameAr: cfg.nameAr,
              leagueLogo,
              round: null,
              status,
              statusText,
              kickoffUtcIso: new Date(utcMs).toISOString(),
              meccaDate,
              meccaTime,
              meccaTime12Ar,
              channel: espnChannel,
              home: {
                name: homeC.team.shortDisplayName || homeC.team.displayName || '',
                logo: homeC.team.logo || null,
                score: parseS(homeC.score),
              },
              away: {
                name: awayC.team.shortDisplayName || awayC.team.displayName || '',
                logo: awayC.team.logo || null,
                score: parseS(awayC.score),
              },
            });
          }
        } catch {
          // Ignore single-league ESPN failure
        }
      }),
    );

    return out;
  }

  function normalizeBroadcastText(raw: string): string {
    let s = raw
      .toLowerCase()
      .replace(/[\u064B-\u065F]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه');

    // Convert Arabic-Indic digits to ASCII digits
    s = s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

    const replacements: Array<[RegExp, string]> = [
      [/بي ان سبورتس|بي ان سبورت|بين سبورتس|بين سبورت/g, 'bein sports'],
      [/بى ان سبورتس|بى ان سبورت/g, 'bein sports'],
      [/beinsports/g, 'bein sports'],
      [/اكسترا/g, 'xtra'],
      [/الاخباريه/g, 'news'],
      [/بريميوم/g, 'premium'],
      [/اون تايم سبورتس|اون تايم سبورت|اون سبورتس|اون سبورت/g, 'ontime sports'],
      [/ابو ظبي الرياضيه|ابوظبي الرياضيه/g, 'abu dhabi sports'],
      [/دبي الرياضيه/g, 'dubai sports'],
      [/الشارقه الرياضيه/g, 'sharjah sports'],
      [/العراقيه الرياضيه/g, 'al iraqia sport'],
      [/عمان الرياضيه/g, 'oman sports'],
      [/البحرين الرياضيه/g, 'bahrain sports'],
      [/الكويت الرياضيه/g, 'ktv sport'],
      [/الاردن الرياضيه|الاردنيه الرياضيه/g, 'jordan sport'],
      [/الرياضيه المغربيه|المغربيه الرياضيه|قناه الرياضيه/g, 'arryadia'],
      [/السعوديه الرياضيه|الرياضيه السعوديه/g, 'ksa sports'],
      [/اس اس سي/g, 'ssc'],
      [/الكاس/g, 'alkass'],
      [/ام بي سي مصر/g, 'mbc masr'],
      [/ام بي سي/g, 'mbc'],
      [/يوروسبورت/g, 'eurosport'],
      [/فوكس سبورتس|فوكس سبورت/g, 'fox sports'],
      [/سي بي اس سبورتس|سي بي اس/g, 'cbs sports'],
      [/سكاي سبورتس|سكاي سبورت/g, 'sky sports'],
      [/دازن/g, 'dazn'],
      [/\bsport\b/g, 'sports'],
      [/\b(hd|sd|fhd|uhd|4k|tv|channel|app|live|canli|yayini|قناه|تطبيق|مباشر|مباراه)\b/g, ' '],
    ];

    for (const [re, target] of replacements) {
      s = s.replace(re, ` ${target} `);
    }

    return s.replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function extractChannelNumbers(norm: string): string[] {
    return norm.match(/\b\d{1,2}\b/g) || [];
  }

  function matchSingleBroadcastCandidate(
    segment: string,
    store: CatalogStore,
  ): TvChannel | null {
    const normQuery = normalizeBroadcastText(segment);
    if (!normQuery || normQuery.length < 3) return null;

    const queryTokens = normQuery.split(' ').filter((t) => t.length >= 2 || /^\d+$/.test(t));
    if (queryTokens.length === 0) return null;
    const queryNums = extractChannelNumbers(normQuery);

    let bestChannel: TvChannel | null = null;
    let bestScore = 0;

    for (const ch of store.channels) {
      const candidateNames = [ch.name, ...ch.altNames];
      for (const candRaw of candidateNames) {
        const normCand = normalizeBroadcastText(candRaw);
        if (!normCand) continue;

        const candNums = extractChannelNumbers(normCand);
        // Prevent numbered broadcast channels (e.g., beIN SPORTS 4) from matching wrong numbered/XTRA channels
        if (queryNums.length > 0) {
          const allMatch = queryNums.every((n) => candNums.includes(n));
          if (!allMatch) continue;
        } else if (candNums.length > 0) {
          // If query has no number (e.g., beIN SPORTS XTRA), avoid matching a different numbered edition unless it's main channel 1
          if (!candNums.every((n) => n === '1')) continue;
        }

        if (normQuery === normCand) {
          return ch;
        }

        const candTokens = normCand.split(' ').filter((t) => t.length >= 2 || /^\d+$/.test(t));
        if (candTokens.length === 0) continue;

        const candSet = new Set(candTokens);
        const common = queryTokens.filter((t) => candSet.has(t));
        if (common.length === 0) continue;

        const coverageQuery = common.length / queryTokens.length;
        const coverageCand = common.length / candTokens.length;

        // Require all query tokens to match candidate (or high symmetric overlap)
        if (coverageQuery === 1 && coverageCand >= 0.6) {
          const score = 100 + coverageCand * 20 + (ch.streams[0]?.isHttps ? 5 : 0);
          if (score > bestScore) {
            bestScore = score;
            bestChannel = ch;
          }
        }
      }
    }

    return bestChannel;
  }

  function toMatchedBroadcastChannel(ch: TvChannel): MatchedBroadcastChannel {
    const streamUrl = ch.streams[0]?.url || null;
    return {
      id: ch.id,
      name: ch.name,
      logo: ch.logo,
      countryFlag: ch.countryFlag,
      streamUrl,
      isYoutube: Boolean(streamUrl && streamUrl.startsWith('https://www.youtube.com/embed/')),
      appHref: `/?channel=${encodeURIComponent(ch.id)}`,
    };
  }

  function resolveMatchedBroadcastChannel(
    rawChannelText: string | null,
    store: CatalogStore | null,
  ): MatchedBroadcastChannel | null {
    if (!rawChannelText || !store) return null;
    const segments = rawChannelText
      .split(/[/,|،+&]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const seg of segments) {
      const matched = matchSingleBroadcastCandidate(seg, store);
      if (matched) {
        return toMatchedBroadcastChannel(matched);
      }
    }
    return null;
  }

  function resolveFreeTournamentChannels(
    match: FootballMatch,
    matchedChannelId: string | null,
    store: CatalogStore | null,
  ): MatchedBroadcastChannel[] {
    if (!store || match.leagueId !== 'eng') return [];

    const candidates = store.channels.filter(
      (ch) => PREMIER_LEAGUE_FREE_CHANNEL_IDS.has(ch.id) && ch.id !== matchedChannelId,
    );
    if (candidates.length === 0) return [];

    const priorityScore = (ch: TvChannel): number => {
      let score = 0;
      if (ch.streams.some((s) => isHealthFresh(s.url, s.referer)?.ok)) score += 50;
      if (ch.streams[0]?.isHttps) score += 20;
      if (ch.id === 'CBCSport.az') score += 45;
      if (ch.id === 'beINSportsUSA.us') score += 40;
      if (ch.id === 'NBCSportsNOW.us') score += 35;
      if (ch.id === 'GolazoNetwork.us' || ch.id === 'CBSSportsGolazoNetwork.us') score += 30;
      if (ch.id === 'beINSPORTSXTRA.us') score += 25;
      if (ch.id === 'AzTV.az') score += 20;
      return score;
    };

    const sorted = [...candidates].sort((a, b) => priorityScore(b) - priorityScore(a));
    return sorted.slice(0, 3).map(toMatchedBroadcastChannel);
  }

  app.get('/api/matches', async (req: Request, res: Response) => {
    try {
      const now = new Date();
      const meccaNow = getPartsInTz(now, 'Asia/Riyadh');
      const requestedDateRaw = typeof req.query.date === 'string' ? req.query.date.trim() : '';
      const dateMecca = /^\d{4}-\d{2}-\d{2}$/.test(requestedDateRaw)
        ? requestedDateRaw
        : meccaNow.dateStr;
      const range: 'day' | 'week' = req.query.range === 'week' ? 'week' : 'day';
      const leagueFilter = typeof req.query.league === 'string' ? req.query.league.trim() : 'all';
      const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : 'all';
      const qFilter = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80).toLowerCase() : '';
      const forceRefresh = req.query.force === 'true';

      const targetMeccaDates =
        range === 'week'
          ? [0, 1, 2, 3].map((d) => shiftIsoDate(dateMecca, d))
          : [dateMecca];
      const targetMeccaSet = new Set(targetMeccaDates);

      // Fetch covering Cairo dates (including previous Cairo day for matches crossing midnight UTC+2 -> UTC+3)
      const cairoDatesToFetch = new Set<string>();
      for (const md of targetMeccaDates) {
        cairoDatesToFetch.add(shiftIsoDate(md, -1));
        cairoDatesToFetch.add(md);
      }

      let rawMatches: FootballMatch[] = [];
      try {
        const batches = await Promise.all(
          [...cairoDatesToFetch].map((cd) => fetchYallakoraDay(cd, forceRefresh).catch(() => [])),
        );
        const dedup = new Map<string, FootballMatch>();
        for (const list of batches) {
          for (const m of list) {
            if (targetMeccaSet.has(m.meccaDate) && !dedup.has(m.id)) {
              dedup.set(m.id, m);
            }
          }
        }
        rawMatches = [...dedup.values()];
      } catch {
        rawMatches = [];
      }

      // Automatic ESPN fallback if primary source returned empty across a full week check
      if (rawMatches.length === 0) {
        rawMatches = await fetchEspnFallbackForDates(targetMeccaDates);
      }

      // Sort chronologically by kickoff time
      rawMatches.sort((a, b) => a.kickoffUtcIso.localeCompare(b.kickoffUtcIso));

      // Compute per-league metadata across the full day/week before narrowing to single league filter
      const leagueMetaMap = new Map<string, MatchLeagueMeta>();
      for (const cfg of TARGET_MATCH_LEAGUES) {
        leagueMetaMap.set(cfg.id, {
          id: cfg.id,
          nameAr: cfg.nameAr,
          countryAr: cfg.countryAr,
          matchCount: 0,
          liveCount: 0,
        });
      }
      for (const m of rawMatches) {
        const entry = leagueMetaMap.get(m.leagueId);
        if (entry) {
          entry.matchCount++;
          if (m.status === 'live') entry.liveCount++;
        }
      }

      let filtered = rawMatches;
      if (leagueFilter && leagueFilter !== 'all') {
        filtered = filtered.filter((m) => m.leagueId === leagueFilter);
      }
      if (statusFilter === 'live' || statusFilter === 'upcoming' || statusFilter === 'finished') {
        filtered = filtered.filter((m) => m.status === statusFilter);
      }
      if (qFilter) {
        filtered = filtered.filter(
          (m) =>
            m.home.name.toLowerCase().includes(qFilter) ||
            m.away.name.toLowerCase().includes(qFilter) ||
            m.leagueNameAr.toLowerCase().includes(qFilter) ||
            (m.channel && m.channel.toLowerCase().includes(qFilter)),
        );
      }

      const store =
        cachedCatalog ||
        (await Promise.race([
          loadCatalog().catch(() => null),
          new Promise<null>((r) => setTimeout(() => r(null), 3500)),
        ]));

      const enrichedItems = filtered.map((m) => {
        const matchedChannel = resolveMatchedBroadcastChannel(m.channel, store);
        const freeChannels = resolveFreeTournamentChannels(m, matchedChannel?.id || null, store);
        return {
          ...m,
          matchedChannel,
          freeChannels,
        };
      });

      const payload: MatchesResponse = {
        dateMecca,
        range,
        serverTimeMecca: meccaNow.timeSecStr,
        leagues: [...leagueMetaMap.values()],
        items: enrichedItems,
        total: enrichedItems.length,
        updatedAt: new Date().toISOString(),
      };
      res.json(payload);
    } catch (err) {
      console.error('Error loading matches:', err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'تعذر تحميل مواعيد المباريات حالياً.' });
    }
  });

  app.get('/api/stream-proxy', async (req: Request, res: Response) => {
    try {
      const streamId = typeof req.query.streamId === 'string' ? req.query.streamId.trim() : '';
      const encodedUrl = typeof req.query.u === 'string' ? req.query.u : '';
      const sig = typeof req.query.sig === 'string' ? req.query.sig : '';

      let targetUrl: string | null = null;
      let targetReferer: string | null = null;

      if (streamId) {
        const store = await loadCatalog();
        targetUrl = store.streamUrlById.get(streamId) || null;
        targetReferer = store.streamRefererById.get(streamId) || null;
      } else if (encodedUrl && sig) {
        const verified = verifySignedProxyUrl(encodedUrl, sig);
        if (verified) {
          targetUrl = verified.url;
          targetReferer = verified.referer;
        }
      }

      if (!targetUrl) {
        res.status(400).json({ error: 'معرف البث غير صالح أو منتهي الصلاحية.' });
        return;
      }

      const { response: upstream, finalUrl } = await fetchWithSafeRedirects(
        targetUrl,
        STREAM_PROXY_TIMEOUT_MS,
        targetReferer,
      );
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: 'مصدر البث غير متاح حالياً.' });
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const isPlaylist =
        contentType.toLowerCase().includes('mpegurl') ||
        contentType.toLowerCase().includes('text/plain') ||
        finalUrl.toLowerCase().includes('.m3u8') ||
        finalUrl.toLowerCase().includes('.m3u');

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Access-Control-Allow-Origin', '*');

      if (isPlaylist) {
        const text = await upstream.text();
        if (text.trimStart().startsWith('#EXTM3U')) {
          const rewritten = rewriteM3u8Playlist(text, finalUrl, targetReferer);
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
          res.send(rewritten);
          return;
        }
        res.setHeader('Content-Type', contentType);
        res.send(text);
        return;
      }

      res.setHeader('Content-Type', contentType);
      const len = upstream.headers.get('content-length');
      if (len) res.setHeader('Content-Length', len);

      if (upstream.body) {
        const nodeStream = Readable.fromWeb(upstream.body as unknown as WebReadableStream);
        req.on('close', () => {
          nodeStream.destroy();
        });
        nodeStream.on('error', () => {
          if (!res.headersSent) res.status(502).end();
          else res.end();
        });
        nodeStream.pipe(res);
        return;
      }

      const arrayBuf = await upstream.arrayBuffer();
      res.send(Buffer.from(arrayBuf));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Stream proxy error';
      if (msg.includes('Blocked') || msg.includes('Unsupported') || msg.includes('private')) {
        res.status(403).json({ error: 'عنوان البث مرفوض أمنياً.' });
        return;
      }
      res.status(502).json({ error: 'تعذر الاتصال بمصدر البث المباشر.' });
    }
  });

  registerXtreamRoutes(app, {
    hmacSecret: HMAC_SECRET,
    assertPublicHttpUrl,
    isSafeHttpUrl,
    signProxyUrl,
    rewriteM3u8Playlist,
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        ws: { server: httpServer },
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});
