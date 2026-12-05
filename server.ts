import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import express from 'express';
import type { Request, Response } from 'express';
import { ARAB_COUNTRY_CODES, getCategoryNameAr, getCountryNameAr } from './src/data/translations.ts';
import type {
  CatalogMeta,
  ChannelsResponse,
  ContentRating,
  FreeMovie,
  MoviesResponse,
  MovieStreamInfo,
  StreamSource,
  TvCategory,
  TvChannel,
  TvCountry,
} from './src/types/tv.ts';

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

function isAdultChannel(name: string, categories: string[], isNsfwFlag?: boolean): boolean {
  if (isNsfwFlag) return true;
  if (categories.some((c) => c === 'xxx' || c === 'skoly')) return true;
  return ADULT_PATTERN.test(`${name} ${categories.join(' ')}`);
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

function isHealthFresh(url: string): HealthEntry | null {
  const entry = streamHealthMap.get(url);
  if (!entry) return null;
  if (Date.now() - entry.checkedAt > HEALTH_TTL_MS) {
    streamHealthMap.delete(url);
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

async function verifyStreamUrl(url: string, forceCheck = false): Promise<boolean> {
  if (!forceCheck) {
    const existing = isHealthFresh(url);
    if (existing) return existing.ok;
  }

  const inflight = inflightChecks.get(url);
  if (inflight) return inflight;

  const task = (async (): Promise<boolean> => {
    let ok = false;
    try {
      const { response, finalUrl } = await fetchWithSafeRedirects(url, STREAM_CHECK_TIMEOUT_MS);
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
      streamHealthMap.set(url, { ok, checkedAt: Date.now() });
      scheduleHealthCacheSave();
      inflightChecks.delete(url);
    }
  })();

  inflightChecks.set(url, task);
  return task;
}

async function verifyUrlsConcurrently(urls: string[], concurrency = 25): Promise<void> {
  const unique = [...new Set(urls)].filter((u) => !isHealthFresh(u));
  if (unique.length === 0) return;

  let index = 0;
  const workerCount = Math.min(concurrency, unique.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (index < unique.length) {
        const current = unique[index++];
        if (current) {
          await verifyStreamUrl(current);
        }
      }
    }),
  );
}

function rebuildStoreMeta(store: CatalogStore): void {
  const countryCounts = new Map<string, number>();
  const categoryCounts = new Map<string, number>();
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
    for (const cat of ch.categories) {
      categoryCounts.set(cat, (categoryCounts.get(cat) || 0) + 1);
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
      channelCount: count,
      isArab: ARAB_COUNTRY_CODES.has(code),
    });
  }
  countries.sort((a, b) => b.channelCount - a.channelCount);

  const categories: TvCategory[] = [];
  for (const [id, count] of categoryCounts.entries()) {
    const rawCat = store.categoryMap.get(id);
    const fallbackEn = id === 'geo_restricted' ? 'Geo-Restricted' : id;
    categories.push({
      id,
      nameEn: rawCat?.name || fallbackEn,
      nameAr: getCategoryNameAr(id, rawCat?.name || fallbackEn),
      channelCount: count,
    });
  }
  categories.sort((a, b) => b.channelCount - a.channelCount);

  store.channelById = channelById;
  store.meta = {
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
      const h = isHealthFresh(s.url);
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
      const hasGeo = liveStreams.some((s) => isStreamGeoBlocked(s));
      const hasOpen = liveStreams.some((s) => !isStreamGeoBlocked(s));
      ch.isGeoRestricted = hasGeo;
      ch.hasOpenStream = hasOpen;
      if (!hasGeo) {
        ch.categories = ch.categories.filter((c) => c !== 'geo_restricted');
        if (ch.categories.length === 0) ch.categories = ['general'];
      }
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
      const urlsToCheck: string[] = [];
      for (const ch of store.channels) {
        for (const s of ch.streams) {
          if (!isHealthFresh(s.url)) {
            urlsToCheck.push(s.url);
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

async function loadCatalog(force = false): Promise<CatalogStore> {
  if (!force && cachedCatalog && Date.now() - cachedCatalog.loadedAt < CACHE_TTL_MS) {
    return cachedCatalog;
  }
  if (inflightLoad) {
    return inflightLoad;
  }

  inflightLoad = (async () => {
    await ensureHealthCacheLoaded();
    const [rawCountries, rawCategories, rawChannels, rawStreams, rawLogos] = await Promise.all([
      fetch(`${IPTV_API_BASE}/countries.json`).then((r) => r.json()) as Promise<RawCountry[]>,
      fetch(`${IPTV_API_BASE}/categories.json`).then((r) => r.json()) as Promise<RawCategory[]>,
      fetch(`${IPTV_API_BASE}/channels.json`).then((r) => r.json()) as Promise<RawChannel[]>,
      fetch(`${IPTV_API_BASE}/streams.json`).then((r) => r.json()) as Promise<RawStream[]>,
      fetch(`${IPTV_API_BASE}/logos.json`).then((r) => r.json()) as Promise<RawLogo[]>,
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

      const hasGeoBlockedStream = streams.some((s) => isStreamGeoBlocked(s));
      const hasOpenStream = streams.some((s) => !isStreamGeoBlocked(s));

      if (hasGeoBlockedStream && !cats.includes('geo_restricted')) {
        cats.push('geo_restricted');
      }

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

      const item: TvChannel = {
        id: ch.id,
        name: ch.name,
        altNames: Array.isArray(ch.alt_names) ? ch.alt_names : [],
        country: countryCode,
        countryNameAr,
        countryFlag,
        categories: cats,
        logo: logoMap.get(ch.id)?.url ?? null,
        website: ch.website && isSafeHttpUrl(ch.website) ? ch.website : null,
        streams,
        contentRating,
        isGeoRestricted: hasGeoBlockedStream,
        hasOpenStream,
      };

      channels.push(item);
      channelById.set(item.id, item);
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
        channelCount: count,
        isArab: ARAB_COUNTRY_CODES.has(code),
      });
    }
    countries.sort((a, b) => b.channelCount - a.channelCount);

    const categories: TvCategory[] = [];
    for (const [id, count] of categoryCounts.entries()) {
      const rawCat = categoryMap.get(id);
      const fallbackEn = id === 'geo_restricted' ? 'Geo-Restricted' : id;
      categories.push({
        id,
        nameEn: rawCat?.name || fallbackEn,
        nameAr: getCategoryNameAr(id, rawCat?.name || fallbackEn),
        channelCount: count,
      });
    }
    categories.sort((a, b) => b.channelCount - a.channelCount);

    const store: CatalogStore = {
      channels,
      channelById,
      streamUrlById,
      countryMap,
      categoryMap,
      meta: {
        countries,
        categories,
        totalChannels: channels.length,
        totalStreams,
        arabChannelCount,
        updatedAt: new Date().toISOString(),
      },
      loadedAt: Date.now(),
    };

    // Immediately strip any streams already known dead from disk cache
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

function signProxyUrl(targetUrl: string): string {
  const encoded = Buffer.from(targetUrl, 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', HMAC_SECRET).update(encoded).digest('base64url');
  return `/api/stream-proxy?u=${encoded}&sig=${sig}`;
}

function verifySignedProxyUrl(encoded: string, sig: string): string | null {
  if (!encoded || !sig || encoded.length > 4096 || sig.length > 128) return null;
  const expected = crypto.createHmac('sha256', HMAC_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    return Buffer.from(encoded, 'base64url').toString('utf8');
  } catch {
    return null;
  }
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  connectTimeoutMs = STREAM_PROXY_TIMEOUT_MS,
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = initialUrl;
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
          'User-Agent': 'Mozilla/5.0 (compatible; WorldTVDirectory/1.0)',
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

function rewriteM3u8Playlist(playlistText: string, baseUrl: string): string {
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
          return `URI="${signProxyUrl(abs)}"`;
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
        out.push(signProxyUrl(abs));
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
      const qParam = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100).toLowerCase() : '';
      const idsParam = typeof req.query.ids === 'string' ? req.query.ids.trim().slice(0, 4000) : '';
      const hdOnly = req.query.hdOnly === 'true';
      const httpsOnly = req.query.httpsOnly === 'true';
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
        } else if (ratingParam === 'geo_restricted') {
          list = list.filter((ch) => Boolean(ch.isGeoRestricted));
        }

        if (countryParam && countryParam !== 'ALL') {
          if (countryParam === 'ARAB') {
            list = list.filter((ch) => ARAB_COUNTRY_CODES.has(ch.country));
          } else {
            list = list.filter((ch) => ch.country === countryParam);
          }
        }

        if (categoryParam && categoryParam !== 'all') {
          list = list.filter((ch) => ch.categories.includes(categoryParam));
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
        const uncheckedUrls: string[] = [];
        for (const ch of candidates) {
          for (const s of ch.streams) {
            if (!isHealthFresh(s.url)) {
              uncheckedUrls.push(s.url);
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
          ch.streams.some((s) => isHealthFresh(s.url)?.ok),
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
      const ratingParam = typeof req.query.contentRating === 'string' ? req.query.contentRating.trim() : 'all';

      const getPool = () => {
        let list = store.channels;
        if (countryParam === 'ARAB') {
          list = list.filter((ch) => ARAB_COUNTRY_CODES.has(ch.country));
        } else if (countryParam && countryParam !== 'ALL') {
          list = list.filter((ch) => ch.country === countryParam);
        }
        if (categoryParam && categoryParam !== 'all') {
          list = list.filter((ch) => ch.categories.includes(categoryParam));
        }
        if (ratingParam === 'movies_clips') {
          list = list.filter((ch) => ch.contentRating === 'movies_clips');
        } else if (ratingParam === 'geo_restricted') {
          list = list.filter((ch) => Boolean(ch.isGeoRestricted));
        }
        return list.length > 0 ? list : store.channels;
      };

      let pool = getPool();
      const verifiedWorking = pool.filter((ch) =>
        ch.streams.some((s) => isHealthFresh(s.url)?.ok),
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
        const urls = sampled.flatMap((ch) => ch.streams.map((s) => s.url));
        await verifyUrlsConcurrently(urls, 24);
        pruneDeadFromStore(store);

        pool = getPool();
        const freshWorking = pool.filter((ch) =>
          ch.streams.some((s) => isHealthFresh(s.url)?.ok),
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
        if (url && playbackFailed) {
          streamHealthMap.set(url, { ok: false, checkedAt: Date.now() });
        }
      }

      // Verify any remaining streams on this channel before returning status
      const remainingUrls = channel.streams
        .filter((s) => s.id !== streamId)
        .map((s) => s.url);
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

  // Free Public-Domain Movies via Internet Archive
  const moviesCache = new Map<string, { data: MoviesResponse; at: number }>();
  const MOVIES_CACHE_TTL = 60 * 60 * 1000;
  const GENRE_QUERIES: Record<string, { query: string; labelAr: string }> = {
    all: { query: 'collection:feature_films AND mediatype:movies', labelAr: 'أفلام عامة' },
    action: {
      query: 'collection:feature_films AND mediatype:movies AND (subject:action OR subject:adventure)',
      labelAr: 'أكشن ومغامرات',
    },
    comedy: {
      query: '(collection:comedy_films OR (collection:feature_films AND subject:comedy)) AND mediatype:movies',
      labelAr: 'كوميديا',
    },
    drama: {
      query: 'collection:feature_films AND mediatype:movies AND subject:drama',
      labelAr: 'دراما وكلاسيك',
    },
    scifi: {
      query: '(collection:sci-fi_horror OR (collection:feature_films AND (subject:"science fiction" OR subject:horror))) AND mediatype:movies',
      labelAr: 'خيال علمي ورعب',
    },
    animation: {
      query: 'collection:animationandcartoons AND mediatype:movies',
      labelAr: 'رسوم متحركة',
    },
    noir: {
      query: 'collection:film_noir AND mediatype:movies',
      labelAr: 'تشويق ونوار',
    },
    documentary: {
      query: 'collection:feature_films AND mediatype:movies AND subject:documentary',
      labelAr: 'وثائقية',
    },
  };

  app.get('/api/movies', async (req: Request, res: Response) => {
    try {
      const genre = typeof req.query.genre === 'string' && GENRE_QUERIES[req.query.genre] ? req.query.genre : 'all';
      const qRaw = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
      const pageRaw = Number(req.query.page || 1);
      const limitRaw = Number(req.query.limit || 24);
      const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.floor(limitRaw), 1), 48) : 24;

      const cacheKey = `${genre}:${qRaw.toLowerCase()}:${page}:${limit}`;
      const cached = moviesCache.get(cacheKey);
      if (cached && Date.now() - cached.at < MOVIES_CACHE_TTL) {
        res.json(cached.data);
        return;
      }

      const genreInfo = GENRE_QUERIES[genre];
      const safeSearch = qRaw.replace(/[^\p{L}\p{N}\s-]/gu, ' ').trim();
      let queryStr = `(${genreInfo.query}) AND -subject:exploitation AND -title:sex`;
      if (safeSearch) {
        queryStr += ` AND (${safeSearch})`;
      }

      const params = new URLSearchParams();
      params.set('q', queryStr);
      params.append('fl[]', 'identifier');
      params.append('fl[]', 'title');
      params.append('fl[]', 'year');
      params.append('fl[]', 'description');
      params.append('fl[]', 'downloads');
      params.append('sort[]', 'downloads desc');
      params.set('rows', String(limit));
      params.set('page', String(page));
      params.set('output', 'json');

      const upstream = await fetch(`https://archive.org/advancedsearch.php?${params.toString()}`, {
        signal: AbortSignal.timeout(15000),
      });
      if (!upstream.ok) {
        res.status(502).json({ error: 'تعذر جلب قائمة الأفلام المجانية حالياً.' });
        return;
      }

      const json = (await upstream.json()) as {
        response?: {
          numFound?: number;
          docs?: Array<{
            identifier?: string;
            title?: string | string[];
            year?: string | number;
            description?: string | string[];
            downloads?: number;
          }>;
        };
      };

      const numFound = json.response?.numFound || 0;
      const docs = json.response?.docs || [];
      const items: FreeMovie[] = docs
        .filter((d) => typeof d.identifier === 'string' && /^[A-Za-z0-9._-]+$/.test(d.identifier))
        .map((d) => {
          const id = d.identifier as string;
          const title = Array.isArray(d.title) ? d.title[0] : d.title || id;
          const descRaw = Array.isArray(d.description) ? d.description[0] : d.description || null;
          const cleanDesc = descRaw ? descRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220) : null;
          return {
            id,
            title,
            year: d.year ? String(d.year) : null,
            description: cleanDesc,
            genre: genreInfo.labelAr,
            poster: `https://archive.org/services/img/${encodeURIComponent(id)}`,
            downloads: typeof d.downloads === 'number' ? d.downloads : 0,
          };
        });

      const payload: MoviesResponse = {
        items,
        total: numFound,
        page,
        totalPages: Math.max(1, Math.ceil(numFound / limit)),
      };
      moviesCache.set(cacheKey, { data: payload, at: Date.now() });
      res.json(payload);
    } catch (err) {
      console.error('Error fetching free movies:', err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'تعذر تحميل الأفلام المجانية.' });
    }
  });

  app.get('/api/movies/:id/stream', async (req: Request, res: Response) => {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!/^[A-Za-z0-9._-]{1,120}$/.test(id)) {
        res.status(400).json({ error: 'معرف الفيلم غير صالح.' });
        return;
      }

      const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(id)}`, {
        signal: AbortSignal.timeout(15000),
      });
      if (!metaRes.ok) {
        res.status(404).json({ error: 'تعذر العثور على ملف الفيلم.' });
        return;
      }

      const meta = (await metaRes.json()) as {
        files?: Array<{ name?: string; format?: string; length?: string }>;
      };

      const files = Array.isArray(meta.files) ? meta.files : [];
      const mp4Files = files.filter(
        (f) => typeof f.name === 'string' && /\.(mp4|webm|ogv)$/i.test(f.name) && !f.name.startsWith('__'),
      );

      if (mp4Files.length === 0) {
        res.status(404).json({ error: 'لا يتوفر رابط تشغيل مباشر متوافق مع المتصفح لهذا الفيلم.' });
        return;
      }

      // Prefer standard h.264 / MPEG4 mp4 over low-res 512kb if available
      mp4Files.sort((a, b) => {
        const aScore = (a.name?.endsWith('.mp4') ? 10 : 0) + (a.name?.includes('512kb') ? -3 : 3) + ((a.format || '').toLowerCase().includes('h.264') ? 5 : 0);
        const bScore = (b.name?.endsWith('.mp4') ? 10 : 0) + (b.name?.includes('512kb') ? -3 : 3) + ((b.format || '').toLowerCase().includes('h.264') ? 5 : 0);
        return bScore - aScore;
      });

      const chosen = mp4Files[0];
      const fileName = chosen.name as string;
      const encodedPath = fileName
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');
      const streamUrl = `https://archive.org/download/${encodeURIComponent(id)}/${encodedPath}`;
      const durationSeconds = chosen.length && !Number.isNaN(Number(chosen.length)) ? Number(chosen.length) : null;

      const info: MovieStreamInfo = {
        id,
        streamUrl,
        durationSeconds,
        quality: chosen.name?.includes('512kb') ? 'SD' : 'HD MP4',
      };
      res.json(info);
    } catch (err) {
      console.error('Error resolving movie stream:', err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'تعذر تجهيز رابط تشغيل الفيلم.' });
    }
  });

  app.get('/api/stream-proxy', async (req: Request, res: Response) => {
    try {
      const streamId = typeof req.query.streamId === 'string' ? req.query.streamId.trim() : '';
      const encodedUrl = typeof req.query.u === 'string' ? req.query.u : '';
      const sig = typeof req.query.sig === 'string' ? req.query.sig : '';

      let targetUrl: string | null = null;

      if (streamId) {
        const store = await loadCatalog();
        targetUrl = store.streamUrlById.get(streamId) || null;
      } else if (encodedUrl && sig) {
        targetUrl = verifySignedProxyUrl(encodedUrl, sig);
      }

      if (!targetUrl) {
        res.status(400).json({ error: 'معرف البث غير صالح أو منتهي الصلاحية.' });
        return;
      }

      const { response: upstream, finalUrl } = await fetchWithSafeRedirects(targetUrl);
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: 'مصدر البث غير متاح حالياً.' });
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const isPlaylist =
        contentType.toLowerCase().includes('mpegurl') ||
        finalUrl.toLowerCase().includes('.m3u8') ||
        finalUrl.toLowerCase().includes('.m3u');

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Access-Control-Allow-Origin', '*');

      if (isPlaylist) {
        const text = await upstream.text();
        if (text.trimStart().startsWith('#EXTM3U')) {
          const rewritten = rewriteM3u8Playlist(text, finalUrl);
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

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});
