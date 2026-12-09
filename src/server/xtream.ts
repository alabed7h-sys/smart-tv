import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import type { Express, Request, Response } from 'express';
import type {
  IptvAccountStatus,
  IptvCategoriesResponse,
  IptvCategory,
  IptvEpisode,
  IptvItem,
  IptvItemsResponse,
  IptvMediaType,
  IptvSeasonGroup,
  IptvSeriesDetails,
} from '../types/tv.ts';

export interface XtreamRouteDeps {
  hmacSecret: Buffer;
  assertPublicHttpUrl: (rawUrl: string) => Promise<URL>;
  isSafeHttpUrl: (rawUrl: string) => boolean;
  signProxyUrl: (targetUrl: string, referer?: string | null) => string;
  rewriteM3u8Playlist: (playlistText: string, baseUrl: string, referer?: string | null) => string;
}

interface XtreamCredentials {
  serverUrl: string;
  username: string;
  password: string;
  source: 'env' | 'session';
}

interface XtreamAuthResponse {
  user_info?: {
    username?: string;
    status?: string;
    auth?: number;
    exp_date?: string | number | null;
    is_trial?: string | number;
    active_cons?: string | number;
    max_connections?: string | number;
    allowed_output_formats?: string[];
  };
  server_info?: {
    url?: string;
    port?: string;
    https_port?: string;
    server_protocol?: string;
  };
}

interface RawXtreamCategory {
  category_id?: string | number;
  category_name?: string;
  parent_id?: number;
}

interface RawXtreamLiveStream {
  stream_id?: string | number;
  name?: string;
  stream_icon?: string | null;
  epg_channel_id?: string | null;
  added?: string | number | null;
  is_adult?: string | number;
  category_id?: string | number | null;
}

interface RawXtreamVodStream {
  stream_id?: string | number;
  name?: string;
  title?: string;
  year?: string | number | null;
  stream_icon?: string | null;
  rating?: string | number | null;
  added?: string | number | null;
  is_adult?: string | number;
  category_id?: string | number | null;
  container_extension?: string | null;
}

interface RawXtreamSeries {
  series_id?: string | number;
  name?: string;
  title?: string;
  cover?: string | null;
  plot?: string | null;
  cast?: string | null;
  director?: string | null;
  genre?: string | null;
  releaseDate?: string | null;
  release_date?: string | null;
  last_modified?: string | number | null;
  rating?: string | number | null;
  is_adult?: string | number;
  category_id?: string | number | null;
}

interface RawXtreamSeriesInfo {
  seasons?: Array<{
    season_number?: number | string;
    name?: string;
    cover?: string | null;
  }>;
  info?: {
    name?: string;
    cover?: string | null;
    plot?: string | null;
    cast?: string | null;
    director?: string | null;
    genre?: string | null;
    releaseDate?: string | null;
    rating?: string | number | null;
  };
  episodes?: Record<
    string,
    Array<{
      id?: string | number;
      episode_num?: number | string;
      title?: string;
      container_extension?: string | null;
      info?: {
        movie_image?: string | null;
        duration?: string | null;
        plot?: string | null;
      };
      season?: number | string;
    }>
  >;
}

interface CachedLibraryBucket {
  categories: IptvCategory[];
  items: IptvItem[];
  categoryNameById: Map<string, string>;
  loadedAt: number;
}

interface AccountSessionCache {
  creds: XtreamCredentials;
  auth: XtreamAuthResponse | null;
  live?: CachedLibraryBucket;
  vod?: CachedLibraryBucket;
  series?: CachedLibraryBucket;
  inflight: Map<string, Promise<CachedLibraryBucket>>;
}

const XTREAM_PROXY_ORIGIN = 'https://xtremplay.com';
const XTREAM_PROXY_REFERER = 'https://xtremplay.com/';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

const LIBRARY_TTL_MS = 15 * 60 * 1000;
const HOST_MODE_TTL_MS = 60 * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const SAVED_COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60;
const XTREAM_ADULT_PATTERN =
  /\b(xxx|nsfw|porn|erotic|playboy|hustler|brazzers|dorcel|for\s+adults?|adult\s+only|adults?)\b|(\+18|18\+|للكبار|إباحي|اباحي)/i;

const COOKIE_NAME = 'iptv_sid';
const SAVED_COOKIE_NAME = 'iptv_saved';

export function registerXtreamRoutes(app: Express, deps: XtreamRouteDeps): void {
  const hostTransportMode = new Map<string, { mode: 'direct' | 'xtremplay'; at: number }>();
  const sessions = new Map<string, { creds: XtreamCredentials; createdAt: number; maxAgeMs: number }>();
  const accountCaches = new Map<string, AccountSessionCache>();

  const encryptionKey = crypto
    .createHash('sha256')
    .update(process.env.SESSION_SECRET?.trim() || deps.hmacSecret)
    .digest();

  function setPartitionedCookie(res: Response, name: string, value: string, maxAgeSec?: number): void {
    const parts = [
      `${name}=${encodeURIComponent(value)}`,
      'Path=/',
      'HttpOnly',
      'Secure',
      'SameSite=None',
      'Partitioned',
    ];
    if (typeof maxAgeSec === 'number') {
      parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`);
    }
    res.append('Set-Cookie', parts.join('; '));
  }

  function clearPartitionedCookie(res: Response, name: string): void {
    const parts = [
      `${name}=`,
      'Path=/',
      'Max-Age=0',
      'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'HttpOnly',
      'Secure',
      'SameSite=None',
      'Partitioned',
    ];
    res.append('Set-Cookie', parts.join('; '));
  }

  function isValidMutationRequest(req: Request): boolean {
    const customHdr = req.headers['x-requested-with'];
    if (typeof customHdr === 'string' && customHdr.trim().length > 0) {
      return true;
    }
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const forwardedHost =
      typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'].split(',')[0].trim() : '';
    const hostHeader = forwardedHost || (typeof req.headers.host === 'string' ? req.headers.host.trim() : '');
    if (originHeader && hostHeader) {
      try {
        return new URL(originHeader).host.toLowerCase() === hostHeader.toLowerCase();
      } catch {
        return false;
      }
    }
    return false;
  }

  function encryptSavedCredentials(creds: XtreamCredentials): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
    const payload = JSON.stringify({
      s: creds.serverUrl,
      u: creds.username,
      p: creds.password,
    });
    const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
  }

  function decryptSavedCredentials(rawToken: string): XtreamCredentials | null {
    try {
      const parts = rawToken.split('.');
      if (parts.length !== 3) return null;
      const iv = Buffer.from(parts[0], 'base64url');
      const tag = Buffer.from(parts[1], 'base64url');
      const data = Buffer.from(parts[2], 'base64url');
      if (iv.length !== 12 || tag.length !== 16 || data.length === 0) return null;

      const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(decrypted) as { s?: unknown; u?: unknown; p?: unknown };
      if (typeof parsed.s !== 'string' || typeof parsed.u !== 'string' || typeof parsed.p !== 'string') {
        return null;
      }
      if (!deps.isSafeHttpUrl(parsed.s) || !parsed.u || !parsed.p) {
        return null;
      }
      return {
        serverUrl: normalizeXtreamServerUrl(parsed.s),
        username: parsed.u,
        password: parsed.p,
        source: 'session',
      };
    } catch {
      return null;
    }
  }

  function getAccountKey(creds: XtreamCredentials): string {
    return crypto
      .createHash('sha256')
      .update(`${creds.serverUrl}|${creds.username}|${creds.password}`)
      .digest('hex');
  }

  function getOrCreateAccountCache(creds: XtreamCredentials): AccountSessionCache {
    const key = getAccountKey(creds);
    let cache = accountCaches.get(key);
    if (!cache) {
      cache = {
        creds,
        auth: null,
        inflight: new Map(),
      };
      accountCaches.set(key, cache);
    }
    return cache;
  }

  function normalizeXtreamServerUrl(raw: string): string {
    const trimmed = raw.trim();
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    const parsed = new URL(withProtocol);
    let cleanPath = parsed.pathname.replace(/\/+$/, '');
    cleanPath = cleanPath.replace(/\/(player_api|panel_api|get)\.php$/i, '');
    return `${parsed.origin}${cleanPath}`;
  }

  function parseCookie(req: Request, name: string): string | null {
    const header = req.headers.cookie;
    if (!header) return null;
    for (const part of header.split(';')) {
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) continue;
      const k = part.slice(0, eqIdx).trim();
      if (k === name) {
        return decodeURIComponent(part.slice(eqIdx + 1).trim());
      }
    }
    return null;
  }

  function signSessionToken(sessionId: string): string {
    const sig = crypto.createHmac('sha256', deps.hmacSecret).update(sessionId).digest('base64url');
    return `${sessionId}.${sig}`;
  }

  function verifySessionToken(token: string): string | null {
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;
    const sessionId = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    const expected = crypto.createHmac('sha256', deps.hmacSecret).update(sessionId).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    return sessionId;
  }

  function getEnvCredentials(): XtreamCredentials | null {
    const rawUrl = process.env.XTREAM_SERVER_URL?.trim();
    const username = process.env.XTREAM_USERNAME?.trim();
    const password = process.env.XTREAM_PASSWORD?.trim();
    if (!rawUrl || !username || !password) return null;
    try {
      return {
        serverUrl: normalizeXtreamServerUrl(rawUrl),
        username,
        password,
        source: 'env',
      };
    } catch {
      return null;
    }
  }

  function resolveSessionIdFromRequest(req: Request): string | null {
    const now = Date.now();
    for (const [k, entry] of sessions.entries()) {
      if (now - entry.createdAt > entry.maxAgeMs) {
        sessions.delete(k);
      }
    }

    const fromCookie = parseCookie(req, COOKIE_NAME);
    if (fromCookie) {
      const verified = verifySessionToken(fromCookie);
      if (verified && sessions.has(verified)) return verified;
    }

    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      const bearerToken = authHeader.slice(7).trim();
      const verified = verifySessionToken(bearerToken);
      if (verified && sessions.has(verified)) return verified;
    }

    const fromHeader = typeof req.headers['x-iptv-session'] === 'string' ? req.headers['x-iptv-session'] : '';
    if (fromHeader) {
      const verified = verifySessionToken(fromHeader);
      if (verified && sessions.has(verified)) return verified;
    }

    const fromQuery = typeof req.query.st === 'string' ? req.query.st : '';
    if (fromQuery) {
      const verified = verifySessionToken(fromQuery);
      if (verified && sessions.has(verified)) return verified;
    }

    return null;
  }

  function hasValidSavedCookie(req: Request): XtreamCredentials | null {
    const raw = parseCookie(req, SAVED_COOKIE_NAME);
    if (!raw) return null;
    return decryptSavedCredentials(raw);
  }

  function getActiveCredentials(
    req: Request,
    res?: Response,
  ): { creds: XtreamCredentials | null; sessionToken: string | null; saved: boolean } {
    const savedCredsFromCookie = hasValidSavedCookie(req);
    const sid = resolveSessionIdFromRequest(req);
    if (sid) {
      const entry = sessions.get(sid);
      if (entry) {
        return {
          creds: entry.creds,
          sessionToken: signSessionToken(sid),
          saved: Boolean(savedCredsFromCookie),
        };
      }
    }

    if (savedCredsFromCookie) {
      const newSid = crypto.randomBytes(24).toString('base64url');
      sessions.set(newSid, {
        creds: savedCredsFromCookie,
        createdAt: Date.now(),
        maxAgeMs: SAVED_COOKIE_MAX_AGE_SEC * 1000,
      });
      const signedToken = signSessionToken(newSid);
      if (res) {
        setPartitionedCookie(res, COOKIE_NAME, signedToken, SAVED_COOKIE_MAX_AGE_SEC);
      }
      return {
        creds: savedCredsFromCookie,
        sessionToken: signedToken,
        saved: true,
      };
    }

    const envCreds = getEnvCredentials();
    if (envCreds) {
      return { creds: envCreds, sessionToken: null, saved: Boolean(savedCredsFromCookie) };
    }
    return { creds: null, sessionToken: null, saved: false };
  }

  function buildSessionQuerySuffix(sessionToken: string | null): string {
    return sessionToken ? `?st=${encodeURIComponent(sessionToken)}` : '';
  }

  function signImageUrl(rawUrl: string | null | undefined): string | null {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed || !deps.isSafeHttpUrl(trimmed)) return null;
    const encoded = Buffer.from(trimmed, 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', deps.hmacSecret).update(encoded).digest('base64url');
    return `/api/iptv/image?u=${encoded}&sig=${sig}`;
  }

  function verifySignedImageUrl(encoded: string, sig: string): string | null {
    if (!encoded || !sig || encoded.length > 4096 || sig.length > 128) return null;
    const expected = crypto.createHmac('sha256', deps.hmacSecret).update(encoded).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    try {
      const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
      return deps.isSafeHttpUrl(decoded) ? decoded : null;
    } catch {
      return null;
    }
  }

  function isCloudflareChallenge(status: number, headers: Headers, bodyStart: string): boolean {
    const server = (headers.get('server') || '').toLowerCase();
    const ct = (headers.get('content-type') || '').toLowerCase();
    if (status === 403 || status === 503) {
      if (server.includes('cloudflare') || ct.includes('text/html') || /cf-mitigated|just a moment|cloudflare/i.test(bodyStart)) {
        return true;
      }
    }
    return false;
  }

  async function xtreamFetch(
    rawTargetUrl: string,
    options?: { timeoutMs?: number; rangeHeader?: string | null },
  ): Promise<{ response: globalThis.Response; viaProxy: boolean }> {
    const timeoutMs = options?.timeoutMs ?? 15000;
    const parsedTarget = await deps.assertPublicHttpUrl(rawTargetUrl);
    const hostKey = parsedTarget.hostname.toLowerCase();
    const cachedHost = hostTransportMode.get(hostKey);
    const freshMode =
      cachedHost && Date.now() - cachedHost.at < HOST_MODE_TTL_MS ? cachedHost.mode : null;

    const commonExtraHeaders: Record<string, string> = {};
    if (options?.rangeHeader) {
      commonExtraHeaders.Range = options.rangeHeader;
    }

    const doViaXtremplay = async () => {
      const proxyUrl = `${XTREAM_PROXY_ORIGIN}/api/proxy?${new URLSearchParams({
        url: parsedTarget.toString(),
        ref: XTREAM_PROXY_REFERER,
      }).toString()}`;
      const res = await fetch(proxyUrl, {
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent': BROWSER_UA,
          Referer: XTREAM_PROXY_REFERER,
          Origin: XTREAM_PROXY_ORIGIN,
          Accept: '*/*',
          ...commonExtraHeaders,
        },
      });
      return res;
    };

    if (freshMode === 'xtremplay') {
      const res = await doViaXtremplay();
      return { response: res, viaProxy: true };
    }

    try {
      const directRes = await fetch(parsedTarget.toString(), {
        redirect: 'follow',
        signal: AbortSignal.timeout(Math.min(timeoutMs, 7500)),
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: '*/*',
          ...commonExtraHeaders,
        },
      });

      if (directRes.ok || directRes.status === 206) {
        hostTransportMode.set(hostKey, { mode: 'direct', at: Date.now() });
        return { response: directRes, viaProxy: false };
      }

      const ct = (directRes.headers.get('content-type') || '').toLowerCase();
      let snippet = '';
      if (ct.includes('text/html') || directRes.status === 403 || directRes.status === 503) {
        snippet = await directRes.text().catch(() => '');
      } else {
        await directRes.body?.cancel().catch(() => {});
      }

      if (isCloudflareChallenge(directRes.status, directRes.headers, snippet.slice(0, 800))) {
        const proxyRes = await doViaXtremplay();
        if (proxyRes.ok || proxyRes.status === 206) {
          hostTransportMode.set(hostKey, { mode: 'xtremplay', at: Date.now() });
        }
        return { response: proxyRes, viaProxy: true };
      }

      return { response: directRes, viaProxy: false };
    } catch {
      const proxyRes = await doViaXtremplay();
      if (proxyRes.ok || proxyRes.status === 206) {
        hostTransportMode.set(hostKey, { mode: 'xtremplay', at: Date.now() });
      }
      return { response: proxyRes, viaProxy: true };
    }
  }

  async function fetchXtreamJson<T>(
    creds: XtreamCredentials,
    action?: string,
    extraParams?: Record<string, string>,
  ): Promise<T> {
    const params = new URLSearchParams({
      username: creds.username,
      password: creds.password,
    });
    if (action) params.set('action', action);
    if (extraParams) {
      for (const [k, v] of Object.entries(extraParams)) {
        params.set(k, v);
      }
    }
    const targetUrl = `${creds.serverUrl}/player_api.php?${params.toString()}`;
    const { response } = await xtreamFetch(targetUrl, { timeoutMs: 22000 });
    if (!response.ok) {
      throw new Error(`HTTP_${response.status}`);
    }
    return (await response.json()) as T;
  }

  function formatExpiry(expRaw: string | number | null | undefined): {
    expiresAtIso: string | null;
    expiresLabel: string | null;
  } {
    if (expRaw === null || expRaw === undefined || expRaw === '' || expRaw === '0') {
      return { expiresAtIso: null, expiresLabel: null };
    }
    const sec = Number(expRaw);
    if (!Number.isFinite(sec) || sec <= 0) {
      return { expiresAtIso: null, expiresLabel: null };
    }
    const dt = new Date(sec * 1000);
    if (Number.isNaN(dt.getTime())) {
      return { expiresAtIso: null, expiresLabel: null };
    }
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Riyadh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
    return {
      expiresAtIso: dt.toISOString(),
      expiresLabel: formatted,
    };
  }

  function isAdultEntry(name: string, isAdultFlag?: string | number): boolean {
    if (String(isAdultFlag || '') === '1') return true;
    return XTREAM_ADULT_PATTERN.test(name);
  }

  async function loadBucket(
    creds: XtreamCredentials,
    mediaType: IptvMediaType,
    sessionToken: string | null,
    force = false,
  ): Promise<CachedLibraryBucket> {
    const cache = getOrCreateAccountCache(creds);
    const existing = cache[mediaType];
    if (!force && existing && Date.now() - existing.loadedAt < LIBRARY_TTL_MS) {
      return existing;
    }

    const inflightKey = mediaType;
    const inflight = cache.inflight.get(inflightKey);
    if (inflight) return inflight;

    const task = (async (): Promise<CachedLibraryBucket> => {
      const catAction =
        mediaType === 'live'
          ? 'get_live_categories'
          : mediaType === 'vod'
            ? 'get_vod_categories'
            : 'get_series_categories';
      const streamAction =
        mediaType === 'live'
          ? 'get_live_streams'
          : mediaType === 'vod'
            ? 'get_vod_streams'
            : 'get_series';

      const [rawCats, rawItems] = await Promise.all([
        fetchXtreamJson<RawXtreamCategory[]>(creds, catAction).catch(() => []),
        fetchXtreamJson<Array<RawXtreamLiveStream | RawXtreamVodStream | RawXtreamSeries>>(
          creds,
          streamAction,
        ),
      ]);

      const blockedCatIds = new Set<string>();
      const catOrder: Array<{ id: string; name: string }> = [];
      const catNameMap = new Map<string, string>();

      if (Array.isArray(rawCats)) {
        for (const c of rawCats) {
          const cid = String(c.category_id ?? '').trim();
          const cname = String(c.category_name ?? '').trim();
          if (!cid || !cname) continue;
          if (isAdultEntry(cname)) {
            blockedCatIds.add(cid);
            continue;
          }
          catOrder.push({ id: cid, name: cname });
          catNameMap.set(cid, cname);
        }
      }

      const items: IptvItem[] = [];
      const countsByCat = new Map<string, number>();
      const stSuffix = buildSessionQuerySuffix(sessionToken);

      if (Array.isArray(rawItems)) {
        for (const raw of rawItems) {
          if (mediaType === 'live') {
            const r = raw as RawXtreamLiveStream;
            const id = String(r.stream_id ?? '').trim();
            const title = String(r.name ?? '').trim();
            const catId = String(r.category_id ?? 'uncategorized').trim() || 'uncategorized';
            if (!id || !title || blockedCatIds.has(catId) || isAdultEntry(title, r.is_adult)) continue;
            const catName = catNameMap.get(catId) || 'أخرى';
            countsByCat.set(catId, (countsByCat.get(catId) || 0) + 1);
            items.push({
              id,
              mediaType: 'live',
              title,
              categoryId: catId,
              categoryName: catName,
              poster: signImageUrl(r.stream_icon),
              streamUrl: `/api/iptv/play/live/${encodeURIComponent(id)}.m3u8${stSuffix}`,
              extension: 'm3u8',
              rating: null,
              year: null,
              plot: null,
              genre: null,
              epgChannelId: r.epg_channel_id || null,
              addedAt: r.added ? Number(r.added) || null : null,
            });
          } else if (mediaType === 'vod') {
            const r = raw as RawXtreamVodStream;
            const id = String(r.stream_id ?? '').trim();
            const title = String(r.name || r.title || '').trim();
            const catId = String(r.category_id ?? 'uncategorized').trim() || 'uncategorized';
            if (!id || !title || blockedCatIds.has(catId) || isAdultEntry(title, r.is_adult)) continue;
            const rawExt = (r.container_extension || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '');
            const ext = rawExt || 'mp4';
            const catName = catNameMap.get(catId) || 'أفلام أخرى';
            countsByCat.set(catId, (countsByCat.get(catId) || 0) + 1);
            items.push({
              id,
              mediaType: 'vod',
              title,
              categoryId: catId,
              categoryName: catName,
              poster: signImageUrl(r.stream_icon),
              streamUrl: `/api/iptv/play/vod/${encodeURIComponent(id)}.${ext}${stSuffix}`,
              extension: ext,
              rating: r.rating !== null && r.rating !== undefined && String(r.rating) !== '0' ? String(r.rating) : null,
              year: r.year ? String(r.year) : null,
              plot: null,
              genre: null,
              epgChannelId: null,
              addedAt: r.added ? Number(r.added) || null : null,
            });
          } else {
            const r = raw as RawXtreamSeries;
            const id = String(r.series_id ?? '').trim();
            const title = String(r.name || r.title || '').trim();
            const catId = String(r.category_id ?? 'uncategorized').trim() || 'uncategorized';
            if (!id || !title || blockedCatIds.has(catId) || isAdultEntry(title, r.is_adult)) continue;
            const catName = catNameMap.get(catId) || 'مسلسلات أخرى';
            countsByCat.set(catId, (countsByCat.get(catId) || 0) + 1);
            const rel = r.releaseDate || r.release_date || null;
            const yearMatch = rel ? String(rel).match(/\d{4}/)?.[0] || null : null;
            items.push({
              id,
              mediaType: 'series',
              title,
              categoryId: catId,
              categoryName: catName,
              poster: signImageUrl(r.cover),
              streamUrl: null,
              extension: 'series',
              rating: r.rating !== null && r.rating !== undefined && String(r.rating) !== '0' ? String(r.rating) : null,
              year: yearMatch,
              plot: r.plot ? String(r.plot).trim() : null,
              genre: r.genre ? String(r.genre).trim() : null,
              epgChannelId: null,
              addedAt: r.last_modified ? Number(r.last_modified) || null : null,
            });
          }
        }
      }

      const categories: IptvCategory[] = [];
      for (const c of catOrder) {
        const count = countsByCat.get(c.id) || 0;
        if (count > 0) {
          categories.push({ id: c.id, name: c.name, itemCount: count });
        }
      }
      for (const [cid, count] of countsByCat.entries()) {
        if (!catNameMap.has(cid) && count > 0) {
          categories.push({ id: cid, name: cid === 'uncategorized' ? 'غير مصنف' : cid, itemCount: count });
        }
      }

      const bucket: CachedLibraryBucket = {
        categories,
        items,
        categoryNameById: catNameMap,
        loadedAt: Date.now(),
      };
      cache[mediaType] = bucket;
      return bucket;
    })().finally(() => {
      cache.inflight.delete(inflightKey);
    });

    cache.inflight.set(inflightKey, task);
    return task;
  }

  function buildStatusResponse(
    creds: XtreamCredentials | null,
    auth: XtreamAuthResponse | null,
    cache: AccountSessionCache | null,
    saved = false,
  ): IptvAccountStatus {
    if (!creds || !auth?.user_info) {
      return {
        connected: false,
        saved: false,
        source: 'none',
        serverUrl: null,
        username: null,
        status: null,
        expiresAtIso: null,
        expiresLabel: null,
        maxConnections: null,
        activeConnections: null,
        liveCount: 0,
        vodCount: 0,
        seriesCount: 0,
      };
    }

    const ui = auth.user_info;
    const { expiresAtIso, expiresLabel } = formatExpiry(ui.exp_date);
    return {
      connected: true,
      saved,
      source: creds.source,
      serverUrl: creds.serverUrl,
      username: ui.username || creds.username,
      status: ui.status || 'Active',
      expiresAtIso,
      expiresLabel,
      maxConnections: ui.max_connections ? Number(ui.max_connections) || 1 : 1,
      activeConnections: ui.active_cons !== undefined ? Number(ui.active_cons) || 0 : 0,
      liveCount: cache?.live?.items.length || 0,
      vodCount: cache?.vod?.items.length || 0,
      seriesCount: cache?.series?.items.length || 0,
    };
  }

  // --- Routes ---

  app.get('/api/iptv/status', async (req: Request, res: Response) => {
    try {
      const { creds, sessionToken, saved } = getActiveCredentials(req, res);
      if (!creds) {
        res.json(buildStatusResponse(null, null, null, false));
        return;
      }
      const cache = getOrCreateAccountCache(creds);
      if (!cache.auth) {
        try {
          const auth = await fetchXtreamJson<XtreamAuthResponse>(creds);
          if (auth?.user_info && Number(auth.user_info.auth) === 1) {
            cache.auth = auth;
          } else {
            res.json(buildStatusResponse(null, null, null, false));
            return;
          }
        } catch {
          res.json(buildStatusResponse(null, null, null, false));
          return;
        }
      }
      res.json({
        ...buildStatusResponse(creds, cache.auth, cache, saved),
        ...(sessionToken ? { sessionToken } : {}),
      });
    } catch {
      res.status(500).json({ error: 'تعذر التحقق من حالة اشتراك IPTV.' });
    }
  });

  app.post('/api/iptv/connect', async (req: Request, res: Response) => {
    if (!isValidMutationRequest(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    try {
      const rawServer = typeof req.body?.serverUrl === 'string' ? req.body.serverUrl.trim() : '';
      const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
      const remember = Boolean(req.body?.remember);

      if (!rawServer || !username || !password) {
        res.status(400).json({ error: 'يرجى إدخال رابط الخادم واسم المستخدم وكلمة المرور.' });
        return;
      }

      if (username.length > 120 || password.length > 120 || rawServer.length > 300) {
        res.status(400).json({ error: 'بيانات الاتصال أطول من الحد المسموح.' });
        return;
      }

      let serverUrl: string;
      try {
        serverUrl = normalizeXtreamServerUrl(rawServer);
        await deps.assertPublicHttpUrl(serverUrl);
      } catch {
        res.status(400).json({ error: 'رابط خادم IPTV غير صالح أو محظور أمنياً.' });
        return;
      }

      const creds: XtreamCredentials = {
        serverUrl,
        username,
        password,
        source: 'session',
      };

      const auth = await fetchXtreamJson<XtreamAuthResponse>(creds);
      if (!auth?.user_info || Number(auth.user_info.auth) !== 1) {
        res.status(401).json({ error: 'بيانات الدخول غير صحيحة أو الاشتراك منتهي الصلاحية.' });
        return;
      }

      const cache = getOrCreateAccountCache(creds);
      cache.auth = auth;

      const sid = crypto.randomBytes(24).toString('base64url');
      const maxAgeMs = remember ? SAVED_COOKIE_MAX_AGE_SEC * 1000 : SESSION_TTL_MS;
      sessions.set(sid, { creds, createdAt: Date.now(), maxAgeMs });
      const signedToken = signSessionToken(sid);

      setPartitionedCookie(
        res,
        COOKIE_NAME,
        signedToken,
        remember ? SAVED_COOKIE_MAX_AGE_SEC : Math.floor(SESSION_TTL_MS / 1000),
      );

      if (remember) {
        setPartitionedCookie(
          res,
          SAVED_COOKIE_NAME,
          encryptSavedCredentials(creds),
          SAVED_COOKIE_MAX_AGE_SEC,
        );
      } else {
        clearPartitionedCookie(res, SAVED_COOKIE_NAME);
      }

      // Pre-warm live categories quietly
      loadBucket(creds, 'live', signedToken).catch(() => {});

      res.json({
        status: buildStatusResponse(creds, auth, cache, remember),
        sessionToken: signedToken,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      console.error('Xtream connect error:', msg);
      res.status(502).json({ error: 'تعذر الاتصال بخادم IPTV حالياً. تأكد من صحة الرابط والبيانات.' });
    }
  });

  app.post('/api/iptv/save', (req: Request, res: Response) => {
    if (!isValidMutationRequest(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const { creds, sessionToken } = getActiveCredentials(req, res);
    if (!creds) {
      res.status(401).json({ error: 'لا يوجد حساب IPTV متصل لحفظه.' });
      return;
    }

    const sid = resolveSessionIdFromRequest(req);
    if (sid) {
      const entry = sessions.get(sid);
      if (entry) {
        entry.maxAgeMs = SAVED_COOKIE_MAX_AGE_SEC * 1000;
        entry.createdAt = Date.now();
      }
    }
    if (sessionToken) {
      setPartitionedCookie(res, COOKIE_NAME, sessionToken, SAVED_COOKIE_MAX_AGE_SEC);
    }
    setPartitionedCookie(
      res,
      SAVED_COOKIE_NAME,
      encryptSavedCredentials(creds),
      SAVED_COOKIE_MAX_AGE_SEC,
    );

    const cache = getOrCreateAccountCache(creds);
    res.json({
      saved: true,
      status: buildStatusResponse(creds, cache.auth, cache, true),
    });
  });

  app.post('/api/iptv/forget', (req: Request, res: Response) => {
    if (!isValidMutationRequest(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    clearPartitionedCookie(res, SAVED_COOKIE_NAME);
    const { creds } = getActiveCredentials(req);
    const cache = creds ? getOrCreateAccountCache(creds) : null;
    res.json({
      saved: false,
      status: buildStatusResponse(creds, cache?.auth || null, cache, false),
    });
  });

  app.post('/api/iptv/disconnect', (req: Request, res: Response) => {
    if (!isValidMutationRequest(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const sid = resolveSessionIdFromRequest(req);
    if (sid) {
      sessions.delete(sid);
    }
    clearPartitionedCookie(res, COOKIE_NAME);
    clearPartitionedCookie(res, SAVED_COOKIE_NAME);
    res.json({ disconnected: true, status: buildStatusResponse(null, null, null, false) });
  });

  app.get('/api/iptv/categories', async (req: Request, res: Response) => {
    try {
      const { creds, sessionToken } = getActiveCredentials(req, res);
      if (!creds) {
        res.status(401).json({ error: 'لا يوجد حساب IPTV متصل حالياً.' });
        return;
      }

      const typeRaw = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : 'live';
      const mediaType: IptvMediaType =
        typeRaw === 'vod' || typeRaw === 'series' ? typeRaw : 'live';
      const force = req.query.force === 'true';

      const bucket = await loadBucket(creds, mediaType, sessionToken, force);
      const payload: IptvCategoriesResponse = {
        mediaType,
        categories: bucket.categories,
        totalItems: bucket.items.length,
      };
      res.json(payload);
    } catch (err) {
      console.error('Xtream categories error:', err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'تعذر جلب تصنيفات IPTV من المصدر.' });
    }
  });

  app.get('/api/iptv/items', async (req: Request, res: Response) => {
    try {
      const { creds, sessionToken } = getActiveCredentials(req, res);
      if (!creds) {
        res.status(401).json({ error: 'لا يوجد حساب IPTV متصل حالياً.' });
        return;
      }

      const typeRaw = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : 'live';
      const mediaType: IptvMediaType =
        typeRaw === 'vod' || typeRaw === 'series' ? typeRaw : 'live';
      const category = typeof req.query.category === 'string' ? req.query.category.trim() : 'all';
      const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80).toLowerCase() : '';
      const pageRaw = Number(req.query.page || 1);
      const limitRaw = Number(req.query.limit || 48);
      const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.floor(limitRaw), 1), 96) : 48;

      const bucket = await loadBucket(creds, mediaType, sessionToken);
      let list = bucket.items;

      if (category && category !== 'all') {
        list = list.filter((item) => item.categoryId === category);
      }

      if (q) {
        list = list.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            item.categoryName.toLowerCase().includes(q),
        );
      }

      const total = list.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage = Math.min(page, totalPages);
      const start = (safePage - 1) * limit;
      const stSuffix = buildSessionQuerySuffix(sessionToken);

      const items = list.slice(start, start + limit).map((item) => ({
        ...item,
        streamUrl:
          item.mediaType === 'live'
            ? `/api/iptv/play/live/${encodeURIComponent(item.id)}.m3u8${stSuffix}`
            : item.mediaType === 'vod'
              ? `/api/iptv/play/vod/${encodeURIComponent(item.id)}.${item.extension}${stSuffix}`
              : null,
      }));

      const payload: IptvItemsResponse = {
        mediaType,
        items,
        total,
        page: safePage,
        totalPages,
      };
      res.json(payload);
    } catch (err) {
      console.error('Xtream items error:', err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'تعذر جلب محتوى IPTV من المصدر.' });
    }
  });

  app.get('/api/iptv/series/:id', async (req: Request, res: Response) => {
    try {
      const { creds, sessionToken } = getActiveCredentials(req, res);
      if (!creds) {
        res.status(401).json({ error: 'لا يوجد حساب IPTV متصل حالياً.' });
        return;
      }

      const seriesId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(seriesId)) {
        res.status(400).json({ error: 'معرف المسلسل غير صالح.' });
        return;
      }

      const rawInfo = await fetchXtreamJson<RawXtreamSeriesInfo>(creds, 'get_series_info', {
        series_id: seriesId,
      });

      const info = rawInfo.info || {};
      const stSuffix = buildSessionQuerySuffix(sessionToken);
      const seasonMetaMap = new Map<number, string>();
      if (Array.isArray(rawInfo.seasons)) {
        for (const s of rawInfo.seasons) {
          const num = Number(s.season_number);
          if (Number.isFinite(num) && s.name) {
            seasonMetaMap.set(num, s.name);
          }
        }
      }

      const seasons: IptvSeasonGroup[] = [];
      const epRecord = rawInfo.episodes || {};
      const sortedSeasonKeys = Object.keys(epRecord).sort((a, b) => Number(a) - Number(b));

      for (const sKey of sortedSeasonKeys) {
        const list = epRecord[sKey];
        if (!Array.isArray(list) || list.length === 0) continue;
        const seasonNumber = Number(sKey) || 1;
        const episodes: IptvEpisode[] = list
          .map((ep) => {
            const epId = String(ep.id ?? '').trim();
            if (!epId) return null;
            const rawExt = (ep.container_extension || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '');
            const ext = rawExt || 'mp4';
            const epNum = Number(ep.episode_num) || 1;
            return {
              id: epId,
              episodeNum: epNum,
              seasonNum: Number(ep.season) || seasonNumber,
              title: String(ep.title || `الحلقة ${epNum}`).trim(),
              duration: ep.info?.duration || null,
              poster: signImageUrl(ep.info?.movie_image || info.cover),
              streamUrl: `/api/iptv/play/series/${encodeURIComponent(epId)}.${ext}${stSuffix}`,
              extension: ext,
            };
          })
          .filter((x): x is IptvEpisode => Boolean(x))
          .sort((a, b) => a.episodeNum - b.episodeNum);

        if (episodes.length > 0) {
          seasons.push({
            seasonNumber,
            label: seasonMetaMap.get(seasonNumber) || `الموسم ${seasonNumber}`,
            episodes,
          });
        }
      }

      const details: IptvSeriesDetails = {
        id: seriesId,
        title: String(info.name || '').trim() || `مسلسل #${seriesId}`,
        poster: signImageUrl(info.cover),
        cover: signImageUrl(info.cover),
        plot: info.plot ? String(info.plot).trim() : null,
        genre: info.genre ? String(info.genre).trim() : null,
        cast: info.cast ? String(info.cast).trim() : null,
        director: info.director ? String(info.director).trim() : null,
        year: info.releaseDate ? String(info.releaseDate).match(/\d{4}/)?.[0] || null : null,
        rating: info.rating ? String(info.rating) : null,
        seasons,
      };

      res.json(details);
    } catch (err) {
      console.error('Xtream series info error:', err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'تعذر تحميل حلقات المسلسل.' });
    }
  });

  app.get('/api/iptv/play/:mediaType/:streamSpec', async (req: Request, res: Response) => {
    try {
      const { creds } = getActiveCredentials(req, res);
      if (!creds) {
        res.status(401).json({ error: 'انتهت جلسة IPTV.' });
        return;
      }

      const rawType = typeof req.params.mediaType === 'string' ? req.params.mediaType.trim().toLowerCase() : '';
      const rawSpec = typeof req.params.streamSpec === 'string' ? req.params.streamSpec.trim() : '';

      if (rawType !== 'live' && rawType !== 'vod' && rawType !== 'series') {
        res.status(400).json({ error: 'نوع الوسائط غير صالح.' });
        return;
      }

      const match = rawSpec.match(/^([A-Za-z0-9_-]{1,32})(?:\.([A-Za-z0-9]{2,6}))?$/);
      if (!match) {
        res.status(400).json({ error: 'معرف التشغيل غير صالح.' });
        return;
      }

      const streamId = match[1];
      const ext = (match[2] || (rawType === 'live' ? 'm3u8' : 'mp4')).toLowerCase();

      const upstreamPath =
        rawType === 'live'
          ? `${creds.serverUrl}/live/${encodeURIComponent(creds.username)}/${encodeURIComponent(creds.password)}/${encodeURIComponent(streamId)}.${ext}`
          : rawType === 'vod'
            ? `${creds.serverUrl}/movie/${encodeURIComponent(creds.username)}/${encodeURIComponent(creds.password)}/${encodeURIComponent(streamId)}.${ext}`
            : `${creds.serverUrl}/series/${encodeURIComponent(creds.username)}/${encodeURIComponent(creds.password)}/${encodeURIComponent(streamId)}.${ext}`;

      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : null;
      const { response: upstream, viaProxy } = await xtreamFetch(upstreamPath, {
        timeoutMs: 18000,
        rangeHeader,
      });

      if (!upstream.ok && upstream.status !== 206) {
        await upstream.body?.cancel().catch(() => {});
        res.status(upstream.status === 404 ? 404 : 502).json({ error: 'رابط البث غير متاح حالياً على الخادم.' });
        return;
      }

      const ct = (upstream.headers.get('content-type') || 'application/octet-stream').toLowerCase();
      const isPlaylist =
        ext === 'm3u8' || ct.includes('mpegurl') || ct.includes('text/plain');

      res.setHeader('Cache-Control', 'no-store');

      if (isPlaylist) {
        const text = await upstream.text();
        if (text.trimStart().startsWith('#EXTM3U')) {
          const baseUrl = upstream.url || (viaProxy ? `${XTREAM_PROXY_ORIGIN}/` : upstreamPath);
          const referer = viaProxy ? XTREAM_PROXY_REFERER : null;
          const rewritten = deps.rewriteM3u8Playlist(text, baseUrl, referer);
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
          res.send(rewritten);
          return;
        }
        res.setHeader('Content-Type', ct);
        res.send(text);
        return;
      }

      res.status(upstream.status === 206 ? 206 : 200);
      res.setHeader(
        'Content-Type',
        ct === 'application/octet-stream' && ext === 'mp4' ? 'video/mp4' : upstream.headers.get('content-type') || 'video/mp4',
      );
      for (const hName of ['content-length', 'content-range', 'accept-ranges']) {
        const val = upstream.headers.get(hName);
        if (val) res.setHeader(hName, val);
      }

      if (upstream.body) {
        const nodeStream = Readable.fromWeb(upstream.body as unknown as WebReadableStream);
        req.on('close', () => nodeStream.destroy());
        nodeStream.on('error', () => {
          if (!res.headersSent) res.status(502).end();
          else res.end();
        });
        nodeStream.pipe(res);
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch {
      res.status(502).json({ error: 'تعذر تشغيل البث من مصدر IPTV.' });
    }
  });

  app.get('/api/iptv/image', async (req: Request, res: Response) => {
    try {
      const encoded = typeof req.query.u === 'string' ? req.query.u : '';
      const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
      const targetUrl = verifySignedImageUrl(encoded, sig);
      if (!targetUrl) {
        res.status(403).end();
        return;
      }

      const { response: upstream } = await xtreamFetch(targetUrl, { timeoutMs: 6500 });
      if (!upstream.ok) {
        await upstream.body?.cancel().catch(() => {});
        res.status(404).end();
        return;
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/')) {
        await upstream.body?.cancel().catch(() => {});
        res.status(415).end();
        return;
      }

      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=86400');

      if (upstream.body) {
        const nodeStream = Readable.fromWeb(upstream.body as unknown as WebReadableStream);
        req.on('close', () => nodeStream.destroy());
        nodeStream.on('error', () => {
          if (!res.headersSent) res.status(404).end();
          else res.end();
        });
        nodeStream.pipe(res);
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch {
      res.status(404).end();
    }
  });
}
