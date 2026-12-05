import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import express from 'express';
import type { Request, Response } from 'express';
import { ARAB_COUNTRY_CODES, getCategoryNameAr, getCountryNameAr } from './src/data/translations.ts';
import type { CatalogMeta, ChannelsResponse, StreamSource, TvCategory, TvChannel, TvCountry } from './src/types/tv.ts';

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
  meta: CatalogMeta;
  loadedAt: number;
}

let cachedCatalog: CatalogStore | null = null;
let inflightLoad: Promise<CatalogStore> | null = null;
let lastManualRefreshAt = 0;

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

async function loadCatalog(force = false): Promise<CatalogStore> {
  if (!force && cachedCatalog && Date.now() - cachedCatalog.loadedAt < CACHE_TTL_MS) {
    return cachedCatalog;
  }
  if (inflightLoad) {
    return inflightLoad;
  }

  inflightLoad = (async () => {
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
      if (ch.is_nsfw || ch.closed) continue;
      const streams = streamsByChannel.get(ch.id);
      if (!streams || streams.length === 0) continue;

      // Sort streams: HTTPS first, then higher resolution
      streams.sort((a, b) => {
        if (a.isHttps !== b.isHttps) return a.isHttps ? -1 : 1;
        return parseQualityScore(b.quality) - parseQualityScore(a.quality);
      });

      const countryCode = (ch.country || 'INT').toUpperCase();
      const rawCountry = countryMap.get(countryCode);
      const countryNameAr = getCountryNameAr(countryCode, rawCountry?.name || countryCode);
      const countryFlag = rawCountry?.flag || '🌐';

      const cats = (ch.categories && ch.categories.length > 0 ? ch.categories : ['general']).map((c) =>
        c.toLowerCase(),
      );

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
      categories.push({
        id,
        nameEn: rawCat?.name || id,
        nameAr: getCategoryNameAr(id, rawCat?.name),
        channelCount: count,
      });
    }
    categories.sort((a, b) => b.channelCount - a.channelCount);

    const store: CatalogStore = {
      channels,
      channelById,
      streamUrlById,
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

    cachedCatalog = store;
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

const MAX_M3U_BYTES = 25 * 1024 * 1024;
const MAX_M3U_CHANNELS = 25000;

async function readResponseTextWithCap(res: globalThis.Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    return await res.text();
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error('Playlist exceeds maximum allowed size');
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks).toString('utf8');
}

function extractExtInfAttr(header: string, attrName: string): string | null {
  const quoted = new RegExp(`${attrName}\\s*=\\s*"([^"]*)"`, 'i').exec(header);
  if (quoted) return quoted[1].trim();
  const singleQuoted = new RegExp(`${attrName}\\s*=\\s*'([^']*)'`, 'i').exec(header);
  if (singleQuoted) return singleQuoted[1].trim();
  const unquoted = new RegExp(`${attrName}\\s*=\\s*([^\\s,]+)`, 'i').exec(header);
  if (unquoted) return unquoted[1].trim();
  return null;
}

function parseM3uPlaylist(
  rawText: string,
  accountId: string,
): { channels: TvChannel[]; groups: { id: string; name: string; channelCount: number }[] } {
  const lines = rawText.split(/\r?\n/);
  const channels: TvChannel[] = [];
  const groupCounts = new Map<string, number>();

  let pendingHeader: string | null = null;
  let pendingExtGrp: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF')) {
      pendingHeader = line;
      pendingExtGrp = null;
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      pendingExtGrp = line.slice(8).trim();
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    if (!isSafeHttpUrl(line)) {
      pendingHeader = null;
      pendingExtGrp = null;
      continue;
    }

    const header = pendingHeader || '';
    const commaIdx = header.lastIndexOf(',');
    const titleFromComma = commaIdx >= 0 ? header.slice(commaIdx + 1).trim() : '';
    const tvgName = extractExtInfAttr(header, 'tvg-name');
    const name = (titleFromComma || tvgName || `قناة ${channels.length + 1}`).slice(0, 140);

    const rawLogo = extractExtInfAttr(header, 'tvg-logo');
    const logo = rawLogo && isSafeHttpUrl(rawLogo) ? rawLogo : null;

    const rawGroup = extractExtInfAttr(header, 'group-title') || pendingExtGrp || 'عامة';
    const groupName = rawGroup.trim() || 'عامة';
    const groupId = groupName;

    const qualityMatch = name.match(/\b(4K|2160p|1080p|720p|480p|FHD|HD|SD)\b/i);
    const quality = qualityMatch ? qualityMatch[1].toUpperCase() : null;

    const streamId = crypto.createHash('sha1').update(`${accountId}:${i}:${line}`).digest('hex').slice(0, 14);
    const isHttps = line.startsWith('https://');
    const proxyUrl = signProxyUrl(line);

    groupCounts.set(groupId, (groupCounts.get(groupId) || 0) + 1);

    channels.push({
      id: `iptv_${accountId}_${channels.length + 1}`,
      name,
      altNames: tvgName && tvgName !== name ? [tvgName] : [],
      country: 'IPTV',
      countryNameAr: groupName,
      countryFlag: '📺',
      categories: [groupId],
      logo,
      website: null,
      streams: [
        {
          id: streamId,
          url: line,
          proxyUrl,
          quality,
          title: groupName,
          isHttps,
          labels: [],
        },
      ],
    });

    pendingHeader = null;
    pendingExtGrp = null;

    if (channels.length >= MAX_M3U_CHANNELS) {
      break;
    }
  }

  const groups = Array.from(groupCounts.entries())
    .map(([id, channelCount]) => ({ id, name: id, channelCount }))
    .sort((a, b) => b.channelCount - a.channelCount);

  return { channels, groups };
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
  app.use('/api/iptv/import', express.json({ limit: '15mb' }));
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
      const pageRaw = Number(req.query.page || 1);
      const limitRaw = Number(req.query.limit || 48);
      const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.floor(limitRaw), 1), 100) : 48;

      let filtered = store.channels;

      if (idsParam) {
        const idSet = new Set(idsParam.split(',').map((s) => s.trim()).filter(Boolean));
        filtered = filtered.filter((ch) => idSet.has(ch.id));
      }

      if (countryParam && countryParam !== 'ALL') {
        if (countryParam === 'ARAB') {
          filtered = filtered.filter((ch) => ARAB_COUNTRY_CODES.has(ch.country));
        } else {
          filtered = filtered.filter((ch) => ch.country === countryParam);
        }
      }

      if (categoryParam && categoryParam !== 'all') {
        filtered = filtered.filter((ch) => ch.categories.includes(categoryParam));
      }

      if (httpsOnly) {
        filtered = filtered.filter((ch) => ch.streams.some((s) => s.isHttps));
      }

      if (hdOnly) {
        filtered = filtered.filter((ch) =>
          ch.streams.some((s) => {
            const score = parseQualityScore(s.quality);
            return score >= 720;
          }),
        );
      }

      if (qParam) {
        filtered = filtered.filter((ch) => {
          if (ch.name.toLowerCase().includes(qParam)) return true;
          if (ch.countryNameAr.toLowerCase().includes(qParam)) return true;
          return ch.altNames.some((alt) => alt.toLowerCase().includes(qParam));
        });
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

      let pool = store.channels.filter((ch) => ch.streams.some((s) => s.isHttps));
      if (countryParam === 'ARAB') {
        pool = pool.filter((ch) => ARAB_COUNTRY_CODES.has(ch.country));
      } else if (countryParam && countryParam !== 'ALL') {
        pool = pool.filter((ch) => ch.country === countryParam);
      }

      if (categoryParam && categoryParam !== 'all') {
        pool = pool.filter((ch) => ch.categories.includes(categoryParam));
      }

      if (pool.length === 0) {
        pool = store.channels;
      }

      const pick = pool[Math.floor(Math.random() * pool.length)] || null;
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

  app.post('/api/catalog/refresh', async (_req: Request, res: Response) => {
    const now = Date.now();
    if (now - lastManualRefreshAt < REFRESH_COOLDOWN_MS && cachedCatalog) {
      res.json(cachedCatalog.meta);
      return;
    }
    try {
      lastManualRefreshAt = now;
      const store = await loadCatalog(true);
      res.json(store.meta);
    } catch (err) {
      console.error('Error refreshing catalog:', err);
      res.status(502).json({ error: 'تعذر تحديث قائمة القنوات.' });
    }
  });

  app.post('/api/iptv/import', express.json({ limit: '15mb' }), async (req: Request, res: Response) => {
    try {
      const body = req.body as { url?: unknown; content?: unknown; accountId?: unknown };
      const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
      const rawContent = typeof body?.content === 'string' ? body.content : '';
      const accountId =
        typeof body?.accountId === 'string' && body.accountId.trim()
          ? body.accountId.trim().slice(0, 40)
          : crypto.randomBytes(6).toString('hex');

      let playlistText = '';

      if (rawContent) {
        playlistText = rawContent;
      } else if (rawUrl) {
        if (!isSafeHttpUrl(rawUrl)) {
          res.status(400).json({ error: 'رابط قائمة التشغيل غير صالح. يجب أن يبدأ بـ http:// أو https://' });
          return;
        }
        const { response: upstream } = await fetchWithSafeRedirects(rawUrl, 25000);
        if (!upstream.ok) {
          res.status(502).json({
            error: `تعذر جلب القائمة من خادم IPTV (رمز الحالة ${upstream.status}). تأكد من صحة الرابط وبيانات الاشتراك.`,
          });
          return;
        }
        playlistText = await readResponseTextWithCap(upstream, MAX_M3U_BYTES);
      } else {
        res.status(400).json({ error: 'يرجى إدخال رابط M3U أو لصق محتوى القائمة.' });
        return;
      }

      if (!playlistText.includes('#EXTINF') && !playlistText.includes('http')) {
        res.status(422).json({
          error: 'الملف المستلم لا يحتوي على قنوات M3U صالحة. تحقق من صحة اسم المستخدم وكلمة المرور أو صيغة الرابط.',
        });
        return;
      }

      const parsed = parseM3uPlaylist(playlistText, accountId);
      if (parsed.channels.length === 0) {
        res.status(422).json({ error: 'لم يتم العثور على أي قنوات صالحة داخل القائمة.' });
        return;
      }

      res.json({
        accountId,
        channels: parsed.channels,
        groups: parsed.groups,
        totalChannels: parsed.channels.length,
        totalGroups: parsed.groups.length,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Import error';
      // Log only error class/message without credentials or query strings
      console.error('IPTV import error:', msg);
      if (msg.includes('Blocked') || msg.includes('Unsupported') || msg.includes('private')) {
        res.status(403).json({ error: 'عنوان الخادم مرفوض أمنياً.' });
        return;
      }
      if (msg.includes('maximum allowed size')) {
        res.status(413).json({ error: 'حجم قائمة التشغيل كبير جداً (الحد الأقصى 25 ميجابايت).' });
        return;
      }
      res.status(502).json({ error: 'تعذر الاتصال بخادم IPTV. تأكد من الرابط أو أن الخادم يعمل.' });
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
