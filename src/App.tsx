import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Film,
  Globe2,
  Heart,
  LayoutGrid,
  List,
  MonitorPlay,
  Moon,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Shuffle,
  Sun,
  Trophy,
  Tv,
} from 'lucide-react';
import { ChannelCard } from './components/ChannelCard';
import { CountrySidebar } from './components/CountrySidebar';
import { IptvSidebar } from './components/IptvSidebar';
import { IptvWorkspace } from './components/IptvWorkspace';
import { LeagueSidebar } from './components/LeagueSidebar';
import { MatchCard } from './components/MatchCard';
import { MovieCard } from './components/MovieCard';
import { MOVIE_GENRES, MovieGenreSidebar } from './components/MovieGenreSidebar';
import { TvPlayerStage } from './components/TvPlayerStage';
import type { ActiveMoviePlayback } from './components/TvPlayerStage';
import { getArabRegionCodes, getArabRegionNameAr, getContinentNameAr } from './data/translations';
import type {
  ActiveIptvPlayback,
  CatalogMeta,
  ChannelsResponse,
  FreeMovie,
  IptvAccountStatus,
  IptvCategoriesResponse,
  IptvCategory,
  IptvEpisode,
  IptvItem,
  IptvItemsResponse,
  IptvMediaType,
  IptvSeriesDetails,
  MatchesResponse,
  MoviesResponse,
  MovieStreamInfo,
  TvChannel,
} from './types/tv';

type NavTab = 'all' | 'iptv' | 'movies' | 'matches' | 'favorites';
type RatingFilter = 'all' | 'movies_clips';
type MatchDatePreset = 'yesterday' | 'today' | 'tomorrow' | 'after_tomorrow' | 'week';
type MatchStatusFilter = 'all' | 'live' | 'upcoming' | 'finished';
type ThemeMode = 'dark' | 'light';

const FAVORITES_KEY = 'worldtv_favorites_v1';
const RECENT_KEY = 'worldtv_recent_v1';
const IPTV_HINT_KEY = 'worldtv_iptv_hint_v1';
const THEME_KEY = 'worldtv_theme_v1';
const PAGE_SIZE = 48;
const MOVIES_PAGE_SIZE = 60;

const INITIAL_IPTV_STATUS: IptvAccountStatus = {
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

function getMeccaTodayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getMeccaClockTime(): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date());
}

function shiftIsoDateClient(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function readStoredIds(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

interface IptvSavedHint {
  serverUrl: string;
  username: string;
}

function readSavedIptvHint(): IptvSavedHint | null {
  try {
    const raw = localStorage.getItem(IPTV_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<IptvSavedHint>;
    if (
      typeof parsed?.serverUrl === 'string' &&
      parsed.serverUrl.trim() &&
      typeof parsed?.username === 'string' &&
      parsed.username.trim()
    ) {
      return { serverUrl: parsed.serverUrl.trim(), username: parsed.username.trim() };
    }
    return null;
  } catch {
    return null;
  }
}

function writeSavedIptvHint(hint: IptvSavedHint | null): void {
  try {
    if (!hint) {
      localStorage.removeItem(IPTV_HINT_KEY);
    } else {
      localStorage.setItem(
        IPTV_HINT_KEY,
        JSON.stringify({ serverUrl: hint.serverUrl, username: hint.username }),
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}

export default function App() {
  const [meta, setMeta] = useState<CatalogMeta | null>(null);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [activeTab, setActiveTab] = useState<NavTab>('all');
  const [showRecentOnly, setShowRecentOnly] = useState(false);
  const [selectedCountry, setSelectedCountry] = useState<string>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedLanguage, setSelectedLanguage] = useState<string>('all');
  const [contentRatingFilter, setContentRatingFilter] = useState<RatingFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [hdOnly, setHdOnly] = useState(false);
  const [httpsOnly, setHttpsOnly] = useState(false);
  const [stableOnly, setStableOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [page, setPage] = useState(1);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const [channelsData, setChannelsData] = useState<ChannelsResponse>({
    items: [],
    total: 0,
    page: 1,
    totalPages: 1,
  });
  const [channelsLoading, setChannelsLoading] = useState(true);
  const [channelsError, setChannelsError] = useState<string | null>(null);

  // YouTube Movies State
  const [selectedMovieGenre, setSelectedMovieGenre] = useState<string>('all');
  const [moviesData, setMoviesData] = useState<MoviesResponse>({
    items: [],
    total: 0,
    page: 1,
    totalPages: 1,
  });
  const [moviesLoading, setMoviesLoading] = useState(false);
  const [moviesError, setMoviesError] = useState<string | null>(null);
  const [loadingMovieId, setLoadingMovieId] = useState<string | null>(null);

  // Live Football Matches State (Mecca Time)
  const [selectedLeague, setSelectedLeague] = useState<string>('all');
  const [matchDatePreset, setMatchDatePreset] = useState<MatchDatePreset>('today');
  const [matchStatusFilter, setMatchStatusFilter] = useState<MatchStatusFilter>('all');
  const [matchesData, setMatchesData] = useState<MatchesResponse | null>(null);
  const [matchesLoading, setMatchesLoading] = useState(false);
  const [matchesRefreshing, setMatchesRefreshing] = useState(false);
  const [matchesError, setMatchesError] = useState<string | null>(null);
  const [meccaClock, setMeccaClock] = useState<string>(() => getMeccaClockTime());
  const [loadingChannelId, setLoadingChannelId] = useState<string | null>(null);

  // Xtream IPTV State (session token stays in React memory only + HttpOnly Partitioned cookie)
  const [iptvSessionToken, setIptvSessionToken] = useState<string | null>(null);
  const iptvTokenRef = useRef<string | null>(null);
  iptvTokenRef.current = iptvSessionToken;

  const [savedIptvHint, setSavedIptvHint] = useState<IptvSavedHint | null>(() => readSavedIptvHint());
  const [iptvStatus, setIptvStatus] = useState<IptvAccountStatus>(INITIAL_IPTV_STATUS);
  const [iptvStatusLoading, setIptvStatusLoading] = useState(true);
  const [iptvMediaType, setIptvMediaType] = useState<IptvMediaType>('live');
  const [iptvCategories, setIptvCategories] = useState<IptvCategory[]>([]);
  const [iptvTotalItems, setIptvTotalItems] = useState(0);
  const [iptvCategoriesLoading, setIptvCategoriesLoading] = useState(false);
  const [iptvSelectedCategory, setIptvSelectedCategory] = useState<string>('all');
  const [iptvItemsData, setIptvItemsData] = useState<IptvItemsResponse>({
    mediaType: 'live',
    items: [],
    total: 0,
    page: 1,
    totalPages: 1,
  });
  const [iptvItemsLoading, setIptvItemsLoading] = useState(false);
  const [iptvItemsError, setIptvItemsError] = useState<string | null>(null);
  const [iptvSelectedSeries, setIptvSelectedSeries] = useState<IptvSeriesDetails | null>(null);
  const [iptvLoadingSeries, setIptvLoadingSeries] = useState(false);
  const [isIptvAccountModalOpen, setIsIptvAccountModalOpen] = useState(false);

  // Active Media Stage
  const [activeChannel, setActiveChannel] = useState<TvChannel | null>(null);
  const [activeMovie, setActiveMovie] = useState<ActiveMoviePlayback | null>(null);
  const [activeIptv, setActiveIptv] = useState<ActiveIptvPlayback | null>(null);

  const [favoriteIds, setFavoriteIds] = useState<string[]>(() =>
    readStoredIds(FAVORITES_KEY).filter((id) => !id.startsWith('iptv_')),
  );
  const [recentIds, setRecentIds] = useState<string[]>(() =>
    readStoredIds(RECENT_KEY).filter((id) => !id.startsWith('iptv_')),
  );
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const playerTopRef = useRef<HTMLDivElement | null>(null);

  const iptvHeaders = useMemo((): Record<string, string> => {
    return {
      'X-Requested-With': 'WorldTVStudio',
      ...(iptvSessionToken ? { Authorization: `Bearer ${iptvSessionToken}` } : {}),
    };
  }, [iptvSessionToken]);

  // Sync Day/Night theme class and persist preference
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Ignore storage quota errors
    }
  }, [theme]);

  // Debounce search query
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Persist favorites & recent channels
  useEffect(() => {
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(favoriteIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [favoriteIds]);

  useEffect(() => {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recentIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [recentIds]);

  const fetchMeta = useCallback(async (silent = false) => {
    if (!silent) {
      setMetaLoading(true);
      setMetaError(null);
    }
    try {
      const res = await fetch('/api/meta');
      if (!res.ok) throw new Error('فشل تحميل بيانات الدول والتصنيفات');
      const data = (await res.json()) as CatalogMeta;
      setMeta(data);
    } catch (err) {
      if (!silent) {
        setMetaError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم');
      }
    } finally {
      if (!silent) {
        setMetaLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchMeta();
  }, [fetchMeta]);

  // Check IPTV connection status on boot (auto-restores from encrypted HttpOnly cookie if saved)
  const fetchIptvStatus = useCallback(async () => {
    setIptvStatusLoading(true);
    try {
      const headers: Record<string, string> = { 'X-Requested-With': 'WorldTVStudio' };
      if (iptvTokenRef.current) {
        headers.Authorization = `Bearer ${iptvTokenRef.current}`;
      }
      const res = await fetch('/api/iptv/status', {
        credentials: 'same-origin',
        headers,
      });
      if (res.ok) {
        const data = (await res.json()) as IptvAccountStatus & { sessionToken?: string };
        if (data.sessionToken) {
          iptvTokenRef.current = data.sessionToken;
          setIptvSessionToken(data.sessionToken);
        }
        const cleanStatus: IptvAccountStatus = {
          connected: Boolean(data.connected),
          saved: Boolean(data.saved),
          source: data.source || 'none',
          serverUrl: data.serverUrl ?? null,
          username: data.username ?? null,
          status: data.status ?? null,
          expiresAtIso: data.expiresAtIso ?? null,
          expiresLabel: data.expiresLabel ?? null,
          maxConnections: data.maxConnections ?? null,
          activeConnections: data.activeConnections ?? null,
          liveCount: data.liveCount ?? 0,
          vodCount: data.vodCount ?? 0,
          seriesCount: data.seriesCount ?? 0,
        };
        setIptvStatus(cleanStatus);
        if (cleanStatus.connected && cleanStatus.saved && cleanStatus.serverUrl && cleanStatus.username) {
          const hint = { serverUrl: cleanStatus.serverUrl, username: cleanStatus.username };
          writeSavedIptvHint(hint);
          setSavedIptvHint(hint);
        }
      }
    } catch {
      // Keep default disconnected status
    } finally {
      setIptvStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchIptvStatus();
  }, [fetchIptvStatus]);

  // Load IPTV categories whenever IPTV tab is active & connected & mediaType changes
  const fetchIptvCategories = useCallback(
    async (force = false) => {
      if (!iptvStatus.connected) {
        setIptvCategories([]);
        setIptvTotalItems(0);
        return;
      }
      setIptvCategoriesLoading(true);
      try {
        const params = new URLSearchParams({ type: iptvMediaType });
        if (force) params.set('force', 'true');
        const res = await fetch(`/api/iptv/categories?${params.toString()}`, {
          credentials: 'same-origin',
          headers: iptvHeaders,
        });
        if (!res.ok) {
          if (res.status === 401) setIptvStatus(INITIAL_IPTV_STATUS);
          return;
        }
        const data = (await res.json()) as IptvCategoriesResponse;
        setIptvCategories(data.categories);
        setIptvTotalItems(data.totalItems);
      } catch {
        // Ignore transient network failure
      } finally {
        setIptvCategoriesLoading(false);
      }
    },
    [iptvStatus.connected, iptvMediaType, iptvHeaders],
  );

  useEffect(() => {
    if (activeTab === 'iptv' && iptvStatus.connected) {
      fetchIptvCategories();
    }
  }, [activeTab, iptvStatus.connected, fetchIptvCategories]);

  // Load paginated IPTV items
  const fetchIptvItems = useCallback(async () => {
    if (activeTab !== 'iptv' || !iptvStatus.connected) return;
    setIptvItemsLoading(true);
    setIptvItemsError(null);
    try {
      const params = new URLSearchParams({
        type: iptvMediaType,
        category: iptvSelectedCategory,
        page: String(page),
        limit: String(PAGE_SIZE),
      });
      if (debouncedQuery) params.set('q', debouncedQuery);
      const res = await fetch(`/api/iptv/items?${params.toString()}`, {
        credentials: 'same-origin',
        headers: iptvHeaders,
      });
      const data = (await res.json()) as IptvItemsResponse & { error?: string };
      if (!res.ok) {
        if (res.status === 401) setIptvStatus(INITIAL_IPTV_STATUS);
        throw new Error(data.error || 'تعذر تحميل قائمة IPTV');
      }
      setIptvItemsData(data);
    } catch (err) {
      setIptvItemsError(err instanceof Error ? err.message : 'تعذر تحميل محتوى IPTV');
    } finally {
      setIptvItemsLoading(false);
    }
  }, [activeTab, iptvStatus.connected, iptvMediaType, iptvSelectedCategory, page, debouncedQuery, iptvHeaders]);

  useEffect(() => {
    fetchIptvItems();
  }, [fetchIptvItems]);

  const handleConnectIptv = useCallback(
    async (
      serverUrl: string,
      username: string,
      password: string,
      remember: boolean,
    ): Promise<string | null> => {
      try {
        const res = await fetch('/api/iptv/connect', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'WorldTVStudio',
          },
          body: JSON.stringify({ serverUrl, username, password, remember }),
        });
        const data = (await res.json()) as {
          status?: IptvAccountStatus;
          sessionToken?: string;
          error?: string;
        };
        if (!res.ok || !data.status) {
          return data.error || 'تعذر الاتصال بحساب IPTV.';
        }
        if (data.sessionToken) {
          iptvTokenRef.current = data.sessionToken;
          setIptvSessionToken(data.sessionToken);
        }
        if (remember && data.status.serverUrl && data.status.username) {
          const hint = { serverUrl: data.status.serverUrl, username: data.status.username };
          writeSavedIptvHint(hint);
          setSavedIptvHint(hint);
        } else if (!remember) {
          writeSavedIptvHint(null);
          setSavedIptvHint(null);
        }
        setIptvStatus(data.status);
        setIptvSelectedCategory('all');
        setIptvSelectedSeries(null);
        setPage(1);
        setNoticeMessage(
          remember
            ? 'تم حفظ بيانات حساب IPTV والاتصال بالمصدر بنجاح.'
            : 'تم الاتصال بحساب IPTV وتحميل تصنيفات المصدر بنجاح.',
        );
        return null;
      } catch {
        return 'تعذر الاتصال بالخادم أثناء التحقق من الحساب.';
      }
    },
    [],
  );

  const handleSaveIptvData = useCallback(async (): Promise<string | null> => {
    try {
      const res = await fetch('/api/iptv/save', {
        method: 'POST',
        credentials: 'same-origin',
        headers: iptvHeaders,
      });
      const data = (await res.json()) as {
        saved?: boolean;
        status?: IptvAccountStatus;
        error?: string;
      };
      if (!res.ok || !data.status) {
        return data.error || 'تعذر حفظ بيانات IPTV حالياً.';
      }
      setIptvStatus(data.status);
      if (data.status.serverUrl && data.status.username) {
        const hint = { serverUrl: data.status.serverUrl, username: data.status.username };
        writeSavedIptvHint(hint);
        setSavedIptvHint(hint);
      }
      setNoticeMessage('تم حفظ بيانات حساب IPTV بأمان للدخول التلقائي.');
      return null;
    } catch {
      return 'تعذر حفظ بيانات IPTV بسبب خطأ في الشبكة.';
    }
  }, [iptvHeaders]);

  const handleForgetIptvData = useCallback(async () => {
    try {
      const res = await fetch('/api/iptv/forget', {
        method: 'POST',
        credentials: 'same-origin',
        headers: iptvHeaders,
      });
      const data = (await res.json()) as { status?: IptvAccountStatus };
      if (res.ok && data.status) {
        setIptvStatus(data.status);
      } else {
        setIptvStatus((prev) => ({ ...prev, saved: false }));
      }
      writeSavedIptvHint(null);
      setSavedIptvHint(null);
      setNoticeMessage('تم مسح البيانات المحفوظة لحساب IPTV.');
    } catch {
      // Ignore transient error
    }
  }, [iptvHeaders]);

  const handleDisconnectIptv = useCallback(async () => {
    try {
      await fetch('/api/iptv/disconnect', {
        method: 'POST',
        credentials: 'same-origin',
        headers: iptvHeaders,
      });
    } catch {
      // Ignore
    }
    iptvTokenRef.current = null;
    setIptvSessionToken(null);
    writeSavedIptvHint(null);
    setSavedIptvHint(null);
    setIptvStatus(INITIAL_IPTV_STATUS);
    setIptvCategories([]);
    setIptvItemsData({ mediaType: 'live', items: [], total: 0, page: 1, totalPages: 1 });
    setIptvSelectedSeries(null);
    if (activeIptv) setActiveIptv(null);
  }, [iptvHeaders, activeIptv]);

  // Fetch YouTube Movies when in movies tab
  const fetchMovies = useCallback(async () => {
    if (activeTab !== 'movies') return;
    setMoviesLoading(true);
    setMoviesError(null);
    try {
      const params = new URLSearchParams();
      params.set('genre', selectedMovieGenre);
      params.set('page', String(page));
      params.set('limit', String(MOVIES_PAGE_SIZE));
      if (debouncedQuery) params.set('q', debouncedQuery);

      const res = await fetch(`/api/movies?${params.toString()}`);
      const data = (await res.json()) as MoviesResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر تحميل أفلام يوتيوب');
      }
      setMoviesData(data);
    } catch (err) {
      setMoviesError(err instanceof Error ? err.message : 'حدث خطأ أثناء تحميل الأفلام');
    } finally {
      setMoviesLoading(false);
    }
  }, [activeTab, selectedMovieGenre, page, debouncedQuery]);

  useEffect(() => {
    fetchMovies();
  }, [fetchMovies]);

  // Live ticking Mecca clock when viewing Matches tab
  useEffect(() => {
    if (activeTab !== 'matches') return;
    setMeccaClock(getMeccaClockTime());
    const timer = window.setInterval(() => {
      setMeccaClock(getMeccaClockTime());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeTab]);

  // Fetch Football Matches (live updated in Mecca Time)
  const fetchMatches = useCallback(
    async (options?: { force?: boolean; silent?: boolean }) => {
      if (activeTab !== 'matches') return;
      const force = Boolean(options?.force);
      const silent = Boolean(options?.silent);
      if (silent || force) {
        setMatchesRefreshing(true);
      } else {
        setMatchesLoading(true);
      }
      if (!silent) setMatchesError(null);

      try {
        const todayMecca = getMeccaTodayIso();
        let targetDate = todayMecca;
        let range: 'day' | 'week' = 'day';
        if (matchDatePreset === 'yesterday') targetDate = shiftIsoDateClient(todayMecca, -1);
        else if (matchDatePreset === 'tomorrow') targetDate = shiftIsoDateClient(todayMecca, 1);
        else if (matchDatePreset === 'after_tomorrow') targetDate = shiftIsoDateClient(todayMecca, 2);
        else if (matchDatePreset === 'week') {
          targetDate = todayMecca;
          range = 'week';
        }

        const params = new URLSearchParams();
        params.set('date', targetDate);
        params.set('range', range);
        params.set('league', selectedLeague);
        params.set('status', matchStatusFilter);
        if (debouncedQuery) params.set('q', debouncedQuery);
        if (force) params.set('force', 'true');

        const res = await fetch(`/api/matches?${params.toString()}`);
        const data = (await res.json()) as MatchesResponse & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'تعذر تحميل مواعيد المباريات');
        }
        setMatchesData(data);
        setMatchesError(null);
      } catch (err) {
        if (!silent) {
          setMatchesError(err instanceof Error ? err.message : 'حدث خطأ أثناء تحميل المباريات');
        }
      } finally {
        setMatchesLoading(false);
        setMatchesRefreshing(false);
      }
    },
    [activeTab, matchDatePreset, selectedLeague, matchStatusFilter, debouncedQuery],
  );

  useEffect(() => {
    fetchMatches();
  }, [fetchMatches]);

  // Auto-refresh live matches every 30 seconds while tab is active
  useEffect(() => {
    if (activeTab !== 'matches') return;
    const interval = window.setInterval(() => {
      fetchMatches({ silent: true });
    }, 30000);
    return () => window.clearInterval(interval);
  }, [activeTab, fetchMatches]);

  // Fetch public catalog channels when in Channels / Favorites tabs
  const fetchPublicChannels = useCallback(async () => {
    if (activeTab === 'movies' || activeTab === 'matches' || activeTab === 'iptv') {
      setChannelsLoading(false);
      setChannelsError(null);
      return;
    }

    const activeIdsList = showRecentOnly
      ? recentIds
      : activeTab === 'favorites'
        ? favoriteIds
        : null;

    if (activeIdsList && activeIdsList.length === 0) {
      setChannelsData({ items: [], total: 0, page: 1, totalPages: 1 });
      setChannelsLoading(false);
      setChannelsError(null);
      return;
    }

    setChannelsLoading(true);
    setChannelsError(null);

    try {
      const params = new URLSearchParams();
      params.set('country', selectedCountry);
      params.set('category', selectedCategory);
      params.set('contentRating', contentRatingFilter);
      params.set('page', String(page));
      params.set('limit', String(PAGE_SIZE));
      if (selectedLanguage !== 'all') params.set('lang', selectedLanguage);
      if (debouncedQuery) params.set('q', debouncedQuery);
      if (hdOnly) params.set('hdOnly', 'true');
      if (httpsOnly) params.set('httpsOnly', 'true');
      if (stableOnly) params.set('stableOnly', 'true');
      if (activeIdsList) params.set('ids', activeIdsList.slice(0, 150).join(','));

      const res = await fetch(`/api/channels?${params.toString()}`);
      if (!res.ok) throw new Error('تعذر تحميل قائمة القنوات');
      const data = (await res.json()) as ChannelsResponse;

      if (showRecentOnly && recentIds.length > 0) {
        const orderMap = new Map(recentIds.map((id, index) => [id, index]));
        data.items.sort((a, b) => (orderMap.get(a.id) ?? 999) - (orderMap.get(b.id) ?? 999));
      }
      setChannelsData(data);
      fetchMeta(true);
    } catch (err) {
      setChannelsError(err instanceof Error ? err.message : 'حدث خطأ غير متوقع');
    } finally {
      setChannelsLoading(false);
    }
  }, [
    activeTab,
    showRecentOnly,
    selectedCountry,
    selectedCategory,
    selectedLanguage,
    contentRatingFilter,
    debouncedQuery,
    hdOnly,
    httpsOnly,
    stableOnly,
    page,
    favoriteIds,
    recentIds,
    fetchMeta,
  ]);

  useEffect(() => {
    fetchPublicChannels();
  }, [fetchPublicChannels]);

  const handleSelectChannel = useCallback((channel: TvChannel) => {
    setActiveMovie(null);
    setActiveIptv(null);
    setActiveChannel(channel);
    setRecentIds((prev) => [channel.id, ...prev.filter((id) => id !== channel.id)].slice(0, 40));
    if (window.innerWidth < 1024) {
      playerTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleSelectMovie = useCallback(async (movie: FreeMovie) => {
    setLoadingMovieId(movie.id);
    setNoticeMessage(null);
    try {
      const res = await fetch(`/api/movies/${encodeURIComponent(movie.id)}/stream`);
      const data = (await res.json()) as MovieStreamInfo & { error?: string };
      if (!res.ok || !data.streamUrl) {
        throw new Error(data.error || 'تعذر تشغيل هذا الفيلم');
      }
      setActiveChannel(null);
      setActiveIptv(null);
      setActiveMovie({ movie, stream: data });
      playerTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      setNoticeMessage(err instanceof Error ? err.message : 'تعذر تجهيز رابط الفيلم.');
    } finally {
      setLoadingMovieId(null);
    }
  }, []);

  const handleSelectIptvItem = useCallback(
    async (item: IptvItem) => {
      setNoticeMessage(null);
      if (item.mediaType === 'series') {
        setIptvLoadingSeries(true);
        try {
          const res = await fetch(`/api/iptv/series/${encodeURIComponent(item.id)}`, {
            credentials: 'same-origin',
            headers: iptvHeaders,
          });
          const data = (await res.json()) as IptvSeriesDetails & { error?: string };
          if (!res.ok) {
            throw new Error(data.error || 'تعذر تحميل حلقات المسلسل');
          }
          setIptvSelectedSeries(data);
        } catch (err) {
          setNoticeMessage(err instanceof Error ? err.message : 'تعذر تحميل تفاصيل المسلسل.');
        } finally {
          setIptvLoadingSeries(false);
        }
        return;
      }

      if (!item.streamUrl) return;
      setActiveChannel(null);
      setActiveMovie(null);
      setActiveIptv({
        id: item.id,
        mediaType: item.mediaType,
        title: item.title,
        subtitle: item.categoryName,
        poster: item.poster,
        streamUrl: item.streamUrl,
        extension: item.extension,
        isLive: item.mediaType === 'live',
      });
      playerTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [iptvHeaders],
  );

  const handleSelectIptvEpisode = useCallback((series: IptvSeriesDetails, ep: IptvEpisode) => {
    setActiveChannel(null);
    setActiveMovie(null);
    setActiveIptv({
      id: ep.id,
      mediaType: 'series',
      title: `${series.title} — ح${ep.episodeNum}`,
      subtitle: `${ep.title} · الموسم ${ep.seasonNum}`,
      poster: ep.poster || series.poster,
      streamUrl: ep.streamUrl,
      extension: ep.extension,
      isLive: false,
    });
    playerTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const handlePlayChannelById = useCallback(async (channelId: string) => {
    setLoadingChannelId(channelId);
    setNoticeMessage(null);
    try {
      const res = await fetch(`/api/channels/${encodeURIComponent(channelId)}`);
      const data = (await res.json()) as TvChannel & { error?: string };
      if (!res.ok || !data.id) {
        throw new Error(data.error || 'تعذر تشغيل هذه القناة حالياً');
      }
      setActiveMovie(null);
      setActiveIptv(null);
      setActiveChannel(data);
      setRecentIds((prev) => [data.id, ...prev.filter((id) => id !== data.id)].slice(0, 40));
      playerTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      setNoticeMessage(err instanceof Error ? err.message : 'تعذر تحميل القناة المطلوبة.');
    } finally {
      setLoadingChannelId(null);
    }
  }, []);

  useEffect(() => {
    const channelParam = new URLSearchParams(window.location.search).get('channel');
    if (channelParam && channelParam.trim()) {
      handlePlayChannelById(channelParam.trim());
    }
  }, [handlePlayChannelById]);

  const handleToggleFavorite = useCallback((channelId: string) => {
    setFavoriteIds((prev) =>
      prev.includes(channelId) ? prev.filter((id) => id !== channelId) : [channelId, ...prev],
    );
  }, []);

  const handleStreamFailed = useCallback(
    async (channel: TvChannel, streamId: string) => {
      try {
        const res = await fetch(`/api/channels/${encodeURIComponent(channel.id)}/prune-stream`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ streamId, playbackFailed: true }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          removedChannel?: boolean;
          channel?: TvChannel;
        };

        if (data.removedChannel) {
          setChannelsData((prev) => ({
            ...prev,
            items: prev.items.filter((c) => c.id !== channel.id),
            total: Math.max(0, prev.total - 1),
          }));
          setFavoriteIds((prev) => prev.filter((id) => id !== channel.id));
          setRecentIds((prev) => prev.filter((id) => id !== channel.id));
          setActiveChannel((prev) => (prev?.id === channel.id ? null : prev));
          setNoticeMessage(`تم حذف قناة "${channel.name}" لأن رابط البث الخاص بها لا يعمل.`);
          fetchMeta(true);
        } else if (data.channel) {
          const updated = data.channel;
          setChannelsData((prev) => ({
            ...prev,
            items: prev.items.map((c) => (c.id === updated.id ? updated : c)),
          }));
          setActiveChannel((prev) => (prev?.id === updated.id ? updated : prev));
        }
      } catch {
        // Ignore transient network errors
      }
    },
    [fetchMeta],
  );

  const handleRandomChannel = useCallback(async () => {
    if (activeTab === 'iptv') {
      const playable = iptvItemsData.items.filter((it) => it.mediaType !== 'series' && it.streamUrl);
      if (playable.length > 0) {
        const pick = playable[Math.floor(Math.random() * playable.length)];
        handleSelectIptvItem(pick);
        return;
      }
      if (!iptvStatus.connected) {
        setIsIptvAccountModalOpen(false);
        return;
      }
    }

    if (activeTab === 'movies' && moviesData.items.length > 0) {
      const pick = moviesData.items[Math.floor(Math.random() * moviesData.items.length)];
      handleSelectMovie(pick);
      return;
    }

    try {
      const params = new URLSearchParams();
      params.set('country', selectedCountry);
      params.set('category', selectedCategory);
      params.set('contentRating', contentRatingFilter);
      if (selectedLanguage !== 'all') params.set('lang', selectedLanguage);
      const res = await fetch(`/api/channels/random?${params.toString()}`);
      if (!res.ok) return;
      const channel = (await res.json()) as TvChannel;
      handleSelectChannel(channel);
    } catch {
      // Ignore transient error
    }
  }, [
    activeTab,
    iptvItemsData.items,
    iptvStatus.connected,
    handleSelectIptvItem,
    moviesData.items,
    handleSelectMovie,
    selectedCountry,
    selectedCategory,
    selectedLanguage,
    contentRatingFilter,
    handleSelectChannel,
  ]);

  const handleNextOrPrev = useCallback(
    (direction: 1 | -1) => {
      if (activeIptv) {
        const playable = iptvItemsData.items.filter((it) => it.mediaType !== 'series' && it.streamUrl);
        if (playable.length > 0) {
          const idx = playable.findIndex(
            (it) => it.id === activeIptv.id && it.mediaType === activeIptv.mediaType,
          );
          const nextIdx = idx === -1 ? 0 : (idx + direction + playable.length) % playable.length;
          handleSelectIptvItem(playable[nextIdx]);
          return;
        }
      }

      const list = channelsData.items;
      if (list.length === 0) return;
      if (!activeChannel) {
        handleSelectChannel(list[0]);
        return;
      }
      const idx = list.findIndex((c) => c.id === activeChannel.id);
      if (idx === -1) {
        handleSelectChannel(list[0]);
        return;
      }
      const nextIdx = (idx + direction + list.length) % list.length;
      handleSelectChannel(list[nextIdx]);
    },
    [activeIptv, iptvItemsData.items, handleSelectIptvItem, channelsData.items, activeChannel, handleSelectChannel],
  );

  const handleNavTab = (tab: NavTab) => {
    setActiveTab(tab);
    setShowRecentOnly(false);
    setPage(1);
    setNoticeMessage(null);
    if (tab !== 'iptv') {
      setIptvSelectedSeries(null);
    }
  };

  const handleSelectCountry = (code: string) => {
    setSelectedCountry(code);
    setShowRecentOnly(false);
    setActiveTab('all');
    setPage(1);
  };

  const handleRatingFilterChange = (next: RatingFilter) => {
    setContentRatingFilter(next);
    setPage(1);
  };

  const resetFilters = () => {
    setActiveTab('all');
    setShowRecentOnly(false);
    setSelectedCountry('ALL');
    setSelectedCategory('all');
    setSelectedLanguage('all');
    setSelectedMovieGenre('all');
    setContentRatingFilter('all');
    setSearchInput('');
    setDebouncedQuery('');
    setHdOnly(false);
    setHttpsOnly(false);
    setStableOnly(false);
    setPage(1);
    setNoticeMessage(null);
  };

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const activeSectionTitle = useMemo(() => {
    if (activeTab === 'iptv') {
      if (!iptvStatus.connected) return 'خدمة IPTV الخاصة بك';
      if (iptvSelectedCategory === 'all') {
        return iptvMediaType === 'live'
          ? 'قنوات IPTV المباشرة'
          : iptvMediaType === 'vod'
            ? 'أفلام IPTV عند الطلب'
            : 'مسلسلات IPTV';
      }
      const foundCat = iptvCategories.find((c) => c.id === iptvSelectedCategory);
      return foundCat ? foundCat.name : 'محتوى IPTV';
    }
    if (activeTab === 'matches') {
      if (selectedLeague === 'all') return 'مواعيد المباريات بتوقيت مكة المكرمة';
      const foundLeague = matchesData?.leagues.find((l) => l.id === selectedLeague);
      return foundLeague ? foundLeague.nameAr : 'مواعيد المباريات';
    }
    if (activeTab === 'movies') {
      const foundGenre = MOVIE_GENRES.find((g) => g.id === selectedMovieGenre);
      return foundGenre ? foundGenre.label : 'أفلام يوتيوب';
    }
    if (showRecentOnly) return 'المشاهدة مؤخراً';
    if (activeTab === 'favorites') return 'القنوات المفضلة';
    if (selectedCountry === 'ALL') return 'جميع دول العالم';
    if (selectedCountry === 'ARAB') return 'القنوات العربية';
    if (getArabRegionCodes(selectedCountry)) {
      return getArabRegionNameAr(selectedCountry);
    }
    if (selectedCountry.startsWith('CONT_')) {
      const foundCont = meta?.continents?.find((ct) => ct.code === selectedCountry);
      return foundCont ? `${foundCont.icon} ${foundCont.nameAr}` : getContinentNameAr(selectedCountry);
    }
    const found = meta?.countries.find((c) => c.code === selectedCountry);
    return found ? `${found.flag} ${found.nameAr}` : selectedCountry;
  }, [
    activeTab,
    iptvStatus.connected,
    iptvSelectedCategory,
    iptvMediaType,
    iptvCategories,
    selectedLeague,
    matchesData?.leagues,
    selectedMovieGenre,
    showRecentOnly,
    selectedCountry,
    meta?.continents,
    meta?.countries,
  ]);

  const totalMatchesAcrossLeagues = useMemo(() => {
    if (!matchesData?.leagues) return 0;
    return matchesData.leagues.reduce((sum, l) => sum + l.matchCount, 0);
  }, [matchesData?.leagues]);

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6FA] dark:bg-[#07090D] text-slate-900 dark:text-slate-100 transition-colors">
      {/* Top Bar: Strict 3-Zone Contract (64px) */}
      <header className="sticky top-0 z-40 h-[64px] bg-white/95 dark:bg-[#07090D]/95 backdrop-blur-md border-b border-slate-200 dark:border-white/[0.07] px-4 sm:px-6 flex items-center justify-between gap-8 transition-colors">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={resetFilters}
          className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/35 dark:border-amber-400/35 flex items-center justify-center text-amber-600 dark:text-amber-400">
            <Tv className="w-4 h-4" />
          </span>
          <span>تلفاز العالم</span>
        </button>

        {/* Zone 2: 5 Single-Line Navigation Links with Icons */}
        <nav
          aria-label="التنقل الرئيسي"
          className="hidden md:flex items-center gap-5 lg:gap-6 text-sm font-medium"
        >
          <button
            type="button"
            onClick={() => handleNavTab('all')}
            className={`inline-flex items-center gap-2 py-2 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'all' && !showRecentOnly
                ? 'text-slate-900 dark:text-white border-amber-500 font-semibold'
                : 'text-slate-600 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Globe2 className="w-4 h-4 text-amber-500 dark:text-amber-400/90" />
            <span>القنوات</span>
          </button>

          <button
            type="button"
            onClick={() => handleNavTab('iptv')}
            className={`inline-flex items-center gap-2 py-2 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'iptv'
                ? 'text-indigo-700 dark:text-indigo-200 border-indigo-500 dark:border-indigo-400 font-semibold'
                : 'text-slate-600 dark:text-slate-400 border-transparent hover:text-indigo-700 dark:hover:text-indigo-200'
            }`}
          >
            <MonitorPlay className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span>IPTV</span>
          </button>

          <button
            type="button"
            onClick={() => handleNavTab('movies')}
            className={`inline-flex items-center gap-2 py-2 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'movies'
                ? 'text-sky-700 dark:text-sky-200 border-sky-500 dark:border-sky-400 font-semibold'
                : 'text-slate-600 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Film className="w-4 h-4 text-sky-600 dark:text-sky-400/90" />
            <span>أفلام يوتيوب</span>
          </button>

          <button
            type="button"
            onClick={() => handleNavTab('matches')}
            className={`inline-flex items-center gap-2 py-2 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'matches'
                ? 'text-emerald-700 dark:text-emerald-200 border-emerald-500 dark:border-emerald-400 font-semibold'
                : 'text-slate-600 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Trophy className="w-4 h-4 text-emerald-600 dark:text-emerald-400/90" />
            <span>المباريات</span>
          </button>

          <button
            type="button"
            onClick={() => handleNavTab('favorites')}
            className={`inline-flex items-center gap-2 py-2 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'favorites' && !showRecentOnly
                ? 'text-slate-900 dark:text-white border-amber-500 font-semibold'
                : 'text-slate-600 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Heart className="w-4 h-4 text-rose-500 dark:text-rose-400/90" />
            <span>المفضلة</span>
          </button>
        </nav>

        {/* Zone 3: 1 Primary Action */}
        <div className="shrink-0">
          {activeTab === 'matches' ? (
            <button
              type="button"
              onClick={() => fetchMatches({ force: true })}
              disabled={matchesRefreshing}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${matchesRefreshing ? 'animate-spin' : ''}`} />
              <span>تحديث مباشر</span>
            </button>
          ) : activeTab === 'iptv' ? (
            iptvStatus.connected ? (
              <button
                type="button"
                onClick={() => setIsIptvAccountModalOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 dark:bg-indigo-500 hover:bg-indigo-500 dark:hover:bg-indigo-400 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>حساب IPTV</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRandomChannel}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 dark:bg-indigo-500 hover:bg-indigo-500 dark:hover:bg-indigo-400 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MonitorPlay className="w-3.5 h-3.5" />
                <span>تجربة البث المجاني</span>
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={handleRandomChannel}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5" />
              <span>{activeTab === 'movies' ? 'فيلم عشوائي' : 'قناة عشوائية'}</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex-1 flex min-w-0">
        {/* Contextual Sidebar */}
        {activeTab === 'iptv' ? (
          <IptvSidebar
            status={iptvStatus}
            mediaType={iptvMediaType}
            categories={iptvCategories}
            totalItems={iptvTotalItems}
            selectedCategory={iptvSelectedCategory}
            loadingCategories={iptvCategoriesLoading}
            onChangeMediaType={(nextType) => {
              setIptvMediaType(nextType);
              setIptvSelectedCategory('all');
              setIptvSelectedSeries(null);
              setPage(1);
            }}
            onSelectCategory={(catId) => {
              setIptvSelectedCategory(catId);
              setIptvSelectedSeries(null);
              setPage(1);
            }}
            onRefreshCategories={() => fetchIptvCategories(true)}
            onOpenAccountModal={() => setIsIptvAccountModalOpen(true)}
            onSaveCredentials={handleSaveIptvData}
            isOpenMobile={isMobileSidebarOpen}
            onCloseMobile={() => setIsMobileSidebarOpen(false)}
          />
        ) : activeTab === 'matches' ? (
          <LeagueSidebar
            leagues={matchesData?.leagues || []}
            selectedLeague={selectedLeague}
            totalMatches={totalMatchesAcrossLeagues}
            onSelectLeague={(leagueId) => setSelectedLeague(leagueId)}
            isOpenMobile={isMobileSidebarOpen}
            onCloseMobile={() => setIsMobileSidebarOpen(false)}
          />
        ) : activeTab === 'movies' ? (
          <MovieGenreSidebar
            selectedGenre={selectedMovieGenre}
            totalMovies={moviesData.total}
            onSelectGenre={(genreId) => {
              setSelectedMovieGenre(genreId);
              setPage(1);
            }}
            isOpenMobile={isMobileSidebarOpen}
            onCloseMobile={() => setIsMobileSidebarOpen(false)}
          />
        ) : (
          <CountrySidebar
            continents={meta?.continents || []}
            arabRegions={meta?.arabRegions || []}
            countries={meta?.countries || []}
            totalChannels={meta?.totalChannels || 0}
            arabChannelCount={meta?.arabChannelCount || 0}
            selectedCountry={selectedCountry}
            onSelectCountry={handleSelectCountry}
            isOpenMobile={isMobileSidebarOpen}
            onCloseMobile={() => setIsMobileSidebarOpen(false)}
          />
        )}

        {/* Main Broadcast Viewport */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 space-y-6 max-w-[1440px] mx-auto w-full">
          {/* Broadcast Player Stage */}
          {(activeTab !== 'matches' || activeChannel || activeMovie || activeIptv) && (
            <div ref={playerTopRef}>
              <TvPlayerStage
                channel={activeChannel}
                activeMovie={activeMovie}
                activeIptv={activeIptv}
                isFavorite={activeChannel ? favoriteSet.has(activeChannel.id) : false}
                onToggleFavorite={handleToggleFavorite}
                onNextChannel={() => handleNextOrPrev(1)}
                onPrevChannel={() => handleNextOrPrev(-1)}
                onRandomChannel={handleRandomChannel}
                onStreamFailed={handleStreamFailed}
              />
            </div>
          )}

          {/* Mobile Quick Nav Strip */}
          <div className="flex md:hidden items-center gap-1.5 overflow-x-auto pb-1">
            {(
              [
                ['all', 'القنوات', Globe2],
                ['iptv', 'IPTV', MonitorPlay],
                ['movies', 'أفلام يوتيوب', Film],
                ['matches', 'المباريات', Trophy],
                ['favorites', 'المفضلة', Heart],
              ] as const
            ).map(([tabId, label, Icon]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => handleNavTab(tabId)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === tabId && !showRecentOnly
                    ? tabId === 'matches'
                      ? 'bg-emerald-500 text-slate-950 font-semibold'
                      : tabId === 'iptv'
                        ? 'bg-indigo-600 dark:bg-indigo-500 text-white font-semibold'
                        : 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {/* Notice Banner */}
          {noticeMessage && (
            <div className="bg-amber-500/10 border border-amber-500/35 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-200">
              <span>{noticeMessage}</span>
              <button
                type="button"
                onClick={() => setNoticeMessage(null)}
                className="text-amber-700 dark:text-amber-300 hover:text-slate-950 dark:hover:text-white shrink-0 cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          )}

          {/* Directory Controls & Search Toolbar */}
          <section aria-label="تصفية المحتوى" className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              {/* Context Heading & Count */}
              <div className="flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={() => setIsMobileSidebarOpen(true)}
                  className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-[#131823] border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-800 dark:text-white whitespace-nowrap shrink-0 cursor-pointer shadow-xs dark:shadow-none"
                >
                  {activeTab === 'iptv' ? (
                    <MonitorPlay className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />
                  ) : activeTab === 'matches' ? (
                    <Trophy className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : activeTab === 'movies' ? (
                    <Film className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  ) : (
                    <Globe2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  )}
                  <span>
                    {activeTab === 'iptv'
                      ? 'تصنيفات IPTV'
                      : activeTab === 'matches'
                        ? 'اختر البطولة'
                        : activeTab === 'movies'
                          ? 'أقسام أفلام يوتيوب'
                          : 'القارات والأقاليم'}
                  </span>
                </button>

                <div>
                  <h2 dir="auto" className="font-display text-lg sm:text-xl font-semibold text-slate-900 dark:text-white">
                    {activeSectionTitle}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums mt-0.5">
                    {activeTab === 'iptv'
                      ? !iptvStatus.connected
                        ? 'اربط اشتراك Xtream IPTV الخاص بك للتصفح والمشاهدة المباشرة'
                        : iptvItemsLoading
                          ? 'جاري تحميل تصنيفات ومحتوى IPTV...'
                          : `${iptvItemsData.total.toLocaleString('en-US')} عنصر متاح · ${iptvCategories.length.toLocaleString('en-US')} تصنيف من المصدر`
                      : activeTab === 'matches'
                        ? matchesLoading
                          ? 'جاري تحميل جدول المباريات المباشر...'
                          : `${(matchesData?.total ?? 0).toLocaleString('en-US')} مباراة · تحديث تلقائي كل 30 ثانية`
                        : activeTab === 'movies'
                          ? moviesLoading
                            ? 'جاري تحميل أفلام يوتيوب...'
                            : `${moviesData.total.toLocaleString('en-US')} فيلم يوتيوب متاح`
                          : channelsLoading
                            ? 'جاري تحميل القنوات...'
                            : `${channelsData.total.toLocaleString('en-US')} قناة متاحة`}
                    {activeTab !== 'movies' && activeTab !== 'matches' && activeTab !== 'iptv' && meta && !channelsLoading
                      ? ` · من إجمالي ${meta.countries.length.toLocaleString('en-US')} دولة`
                      : ''}
                  </p>
                </div>
              </div>

              {/* Search + Contextual Action Filters + Theme Switch */}
              <div className="flex flex-wrap items-center gap-2">
                {activeTab === 'matches' && (
                  <div className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-50 dark:bg-[#0D1A16] border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0">
                    <Clock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>توقيت مكة الآن:</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {meccaClock}
                    </span>
                  </div>
                )}

                {(activeTab !== 'iptv' || iptvStatus.connected) && (
                  <div className="relative flex-1 sm:flex-initial sm:w-56">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder={
                        activeTab === 'iptv'
                          ? 'ابحث في قنوات أو أفلام IPTV...'
                          : activeTab === 'matches'
                            ? 'ابحث بالفريق أو القناة الناقلة...'
                            : activeTab === 'movies'
                              ? 'ابحث عن فيلم على يوتيوب...'
                              : 'ابحث باسم القناة أو الدولة...'
                      }
                      className="w-full bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.09] rounded-lg pr-9 pl-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-amber-500/70"
                    />
                  </div>
                )}

                {activeTab !== 'movies' && activeTab !== 'matches' && activeTab !== 'iptv' && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCountry((prev) => (prev === 'ARAB' ? 'ALL' : 'ARAB'));
                        setShowRecentOnly(false);
                        setPage(1);
                      }}
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedCountry === 'ARAB'
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/45 font-semibold'
                          : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.2]'
                      }`}
                    >
                      القنوات العربية
                    </button>

                    <select
                      aria-label="تصفية حسب اللغة"
                      value={selectedLanguage}
                      onChange={(e) => {
                        setSelectedLanguage(e.target.value);
                        setPage(1);
                      }}
                      className="px-2.5 py-2 rounded-lg text-xs font-medium bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.2] focus:outline-none focus:border-amber-500/70 cursor-pointer"
                    >
                      <option value="all">جميع اللغات</option>
                      {meta?.languages?.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.nameAr} ({lang.channelCount.toLocaleString('en-US')})
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => {
                        setShowRecentOnly((v) => !v);
                        setPage(1);
                      }}
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        showRecentOnly
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/45 font-semibold'
                          : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.2]'
                      }`}
                    >
                      السجل
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setHdOnly((v) => !v);
                        setPage(1);
                      }}
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        hdOnly
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/45 font-semibold'
                          : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.2]'
                      }`}
                    >
                      جودة HD
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setHttpsOnly((v) => !v);
                        setPage(1);
                      }}
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        httpsOnly
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/45 font-semibold'
                          : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.2]'
                      }`}
                    >
                      بث مباشر سريع
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setStableOnly((v) => !v);
                        setPage(1);
                      }}
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        stableOnly
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/45 font-semibold'
                          : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.2]'
                      }`}
                    >
                      الأكثر استقراراً
                    </button>

                    <div className="flex items-center p-1 bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] rounded-lg">
                      <button
                        type="button"
                        onClick={() => setViewMode('grid')}
                        aria-label="عرض شبكي"
                        className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                          viewMode === 'grid'
                            ? 'bg-slate-900/10 dark:bg-white/10 text-slate-900 dark:text-white'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <LayoutGrid className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('list')}
                        aria-label="عرض قائمة"
                        className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                          viewMode === 'list'
                            ? 'bg-slate-900/10 dark:bg-white/10 text-slate-900 dark:text-white'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <List className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </>
                )}

                {/* Day / Night Mode Toggle */}
                <button
                  type="button"
                  onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
                  aria-label={theme === 'dark' ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي'}
                  title={theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي'}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/[0.08] hover:border-amber-500/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {theme === 'dark' ? (
                    <>
                      <Sun className="w-3.5 h-3.5 text-amber-400" />
                      <span>نهاري</span>
                    </>
                  ) : (
                    <>
                      <Moon className="w-3.5 h-3.5 text-indigo-600" />
                      <span>ليلي</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Content Classification Bar */}
            {activeTab !== 'movies' && activeTab !== 'matches' && activeTab !== 'iptv' && (
              <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-3.5 rounded-xl bg-white dark:bg-[#0B0E14] border border-slate-200 dark:border-white/[0.07]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-slate-500 dark:text-slate-400 ml-1 whitespace-nowrap">تصنيف المحتوى:</span>
                  <button
                    type="button"
                    onClick={() => handleRatingFilterChange('all')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      contentRatingFilter === 'all'
                        ? 'bg-slate-900/10 dark:bg-white/15 text-slate-900 dark:text-white font-semibold'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.05]'
                    }`}
                  >
                    الكل
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRatingFilterChange('movies_clips')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      contentRatingFilter === 'movies_clips'
                        ? 'bg-sky-500/15 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300 border-sky-500/60 dark:border-sky-400/60 font-semibold'
                        : 'bg-sky-50 dark:bg-[#0E1821] text-sky-700 dark:text-sky-300/85 border-sky-300 dark:border-sky-500/30 hover:border-sky-400/70'
                    }`}
                  >
                    قنوات أفلام ومقاطع
                  </button>
                </div>

                <span className="text-[11px] text-slate-500 dark:text-slate-500">
                  تمييز الألوان: <span className="text-sky-600 dark:text-sky-400 font-medium">سماوي للأفلام والمقاطع</span>
                </span>
              </div>
            )}

            {/* Matches Date / Status / League Filter Bars */}
            {activeTab === 'matches' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-3.5 rounded-xl bg-white dark:bg-[#0B0E14] border border-slate-200 dark:border-white/[0.07]">
                  <div className="flex items-center gap-1.5 overflow-x-auto">
                    {(
                      [
                        ['yesterday', 'أمس'],
                        ['today', 'اليوم'],
                        ['tomorrow', 'غداً'],
                        ['after_tomorrow', 'بعد غد'],
                        ['week', 'الأيام القادمة'],
                      ] as const
                    ).map(([presetId, label]) => (
                      <button
                        key={presetId}
                        type="button"
                        onClick={() => setMatchDatePreset(presetId)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          matchDatePreset === presetId
                            ? 'bg-emerald-500 text-slate-950 font-semibold'
                            : 'bg-slate-50 dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:border-emerald-400/60'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 overflow-x-auto">
                    {(
                      [
                        ['all', 'كل الحالات'],
                        ['live', 'مباشرة الآن'],
                        ['upcoming', 'لم تبدأ'],
                        ['finished', 'انتهت'],
                      ] as const
                    ).map(([statusId, label]) => (
                      <button
                        key={statusId}
                        type="button"
                        onClick={() => setMatchStatusFilter(statusId)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          matchStatusFilter === statusId
                            ? 'bg-slate-900/10 dark:bg-white/15 text-slate-900 dark:text-white font-semibold'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => setSelectedLeague('all')}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedLeague === 'all'
                        ? 'bg-emerald-500 text-slate-950 font-semibold'
                        : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:border-emerald-400/60'
                    }`}
                  >
                    <span>جميع البطولات</span>
                    <span className="font-mono tabular-nums text-[11px] opacity-80">
                      {totalMatchesAcrossLeagues}
                    </span>
                  </button>

                  {matchesData?.leagues.map((lg) => {
                    const active = selectedLeague === lg.id;
                    return (
                      <button
                        key={lg.id}
                        type="button"
                        onClick={() => setSelectedLeague(lg.id)}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-emerald-500 text-slate-950 font-semibold'
                            : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:border-emerald-400/60'
                        }`}
                      >
                        <span>{lg.nameAr}</span>
                        <span className="font-mono tabular-nums text-[11px] opacity-80">
                          {lg.matchCount}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : activeTab === 'movies' ? (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5">
                {MOVIE_GENRES.map((genre) => {
                  const active = selectedMovieGenre === genre.id;
                  return (
                    <button
                      key={genre.id}
                      type="button"
                      onClick={() => {
                        setSelectedMovieGenre(genre.id);
                        setPage(1);
                      }}
                      className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-sky-500 text-slate-950 font-semibold'
                          : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:border-sky-400/60'
                      }`}
                    >
                      {genre.label}
                    </button>
                  );
                })}
              </div>
            ) : activeTab !== 'iptv' ? (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('all');
                    setPage(1);
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedCategory === 'all'
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.2]'
                  }`}
                >
                  جميع الباقات
                </button>

                {meta?.categories.map((cat) => {
                  const active = selectedCategory === cat.id;
                  const isSportsPriorityCat = cat.id === 'sport';
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setSelectedCategory(cat.id);
                        setPage(1);
                      }}
                      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? isSportsPriorityCat
                            ? 'bg-emerald-500 text-slate-950 font-semibold'
                            : 'bg-amber-500 text-slate-950 font-semibold'
                          : isSportsPriorityCat
                            ? 'bg-emerald-50 dark:bg-[#0D1E19] text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 hover:border-emerald-500/70'
                            : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.2]'
                      }`}
                    >
                      <span>{cat.nameAr}</span>
                      <span
                        className={`font-mono tabular-nums text-[11px] ${
                          active
                            ? 'text-slate-900/80'
                            : isSportsPriorityCat
                              ? 'text-emerald-600 dark:text-emerald-300/80'
                              : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {cat.channelCount.toLocaleString('en-US')}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </section>

          {/* Error Banners for Public Tabs */}
          {activeTab === 'matches' && matchesError && (
            <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-rose-700 dark:text-rose-200">
                  تعذر جلب مواعيد المباريات
                </h3>
                <p className="text-xs text-rose-600 dark:text-rose-300/80 mt-1">{matchesError}</p>
              </div>
              <button
                type="button"
                onClick={() => fetchMatches({ force: true })}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          )}

          {activeTab === 'movies' && moviesError && (
            <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-rose-700 dark:text-rose-200">
                  تعذر جلب أفلام يوتيوب
                </h3>
                <p className="text-xs text-rose-600 dark:text-rose-300/80 mt-1">{moviesError}</p>
              </div>
              <button
                type="button"
                onClick={fetchMovies}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          )}

          {activeTab !== 'movies' && activeTab !== 'matches' && activeTab !== 'iptv' && (metaError || channelsError) && (
            <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-rose-700 dark:text-rose-200">
                  تعذر جلب قائمة القنوات
                </h3>
                <p className="text-xs text-rose-600 dark:text-rose-300/80 mt-1">
                  {metaError || channelsError}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  fetchMeta();
                  fetchPublicChannels();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          )}

          {/* Active Workspace Content */}
          {activeTab === 'iptv' ? (
            <IptvWorkspace
              status={iptvStatus}
              statusLoading={iptvStatusLoading}
              savedHint={savedIptvHint}
              mediaType={iptvMediaType}
              categories={iptvCategories}
              selectedCategory={iptvSelectedCategory}
              itemsData={iptvItemsData}
              itemsLoading={iptvItemsLoading}
              itemsError={iptvItemsError}
              page={page}
              activePlayback={activeIptv}
              selectedSeries={iptvSelectedSeries}
              loadingSeries={iptvLoadingSeries}
              isAccountModalOpen={isIptvAccountModalOpen}
              onCloseAccountModal={() => setIsIptvAccountModalOpen(false)}
              onConnect={handleConnectIptv}
              onSaveCredentials={handleSaveIptvData}
              onForgetCredentials={handleForgetIptvData}
              onDisconnect={handleDisconnectIptv}
              onSelectCategory={(catId) => {
                setIptvSelectedCategory(catId);
                setIptvSelectedSeries(null);
                setPage(1);
              }}
              onSelectItem={handleSelectIptvItem}
              onCloseSeries={() => setIptvSelectedSeries(null)}
              onSelectEpisode={handleSelectIptvEpisode}
              onPageChange={(nextPage) => setPage(nextPage)}
              onRetryItems={fetchIptvItems}
            />
          ) : activeTab === 'matches' ? (
            matchesLoading ? (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-[146px] rounded-xl bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.06] animate-pulse p-4 flex flex-col justify-between"
                  >
                    <div className="h-3 w-1/3 rounded bg-slate-200 dark:bg-white/[0.06]" />
                    <div className="h-8 w-full rounded bg-slate-100 dark:bg-white/[0.05]" />
                    <div className="h-3 w-1/2 rounded bg-slate-100 dark:bg-white/[0.04]" />
                  </div>
                ))}
              </div>
            ) : !matchesData || matchesData.items.length === 0 ? (
              <div className="bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] rounded-xl py-16 px-6 text-center">
                <div className="w-12 h-12 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto mb-3 text-emerald-600 dark:text-emerald-400">
                  <Trophy className="w-5 h-5" />
                </div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  لا توجد مباريات مجدولة ضمن هذا الفلتر حالياً
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 max-w-md mx-auto">
                  بعض البطولات مثل دوري أبطال أوروبا أو الدوري المصري تُلعب في أيام محددة من الأسبوع. يمكنك عرض مباريات الأيام القادمة أو تصفح جميع البطولات.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  {matchDatePreset !== 'week' && (
                    <button
                      type="button"
                      onClick={() => setMatchDatePreset('week')}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <span>عرض مباريات الأيام القادمة</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedLeague('all');
                      setMatchStatusFilter('all');
                      setSearchInput('');
                      setDebouncedQuery('');
                      setMatchDatePreset('today');
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/15 text-slate-800 dark:text-white text-xs font-medium transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>إعادة ضبط الفلاتر</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                {matchesData.items.map((match) => (
                  <MatchCard
                    key={match.id}
                    match={match}
                    showDateLabel={matchDatePreset === 'week'}
                    onPlayChannel={handlePlayChannelById}
                    loadingChannelId={loadingChannelId}
                  />
                ))}
              </div>
            )
          ) : activeTab === 'movies' ? (
            moviesLoading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
                {Array.from({ length: 8 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-[268px] rounded-xl bg-white dark:bg-[#0E1821] border border-sky-200 dark:border-sky-500/20 animate-pulse overflow-hidden"
                  >
                    <div className="aspect-video bg-slate-200 dark:bg-white/[0.05]" />
                    <div className="p-3.5 space-y-2">
                      <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-white/[0.06]" />
                      <div className="h-3 w-full rounded bg-slate-100 dark:bg-white/[0.04]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : moviesData.items.length === 0 ? (
              <div className="bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] rounded-xl py-16 px-6 text-center">
                <div className="w-12 h-12 rounded-full bg-sky-500/10 border border-sky-500/30 flex items-center justify-center mx-auto mb-3 text-sky-600 dark:text-sky-400">
                  <Film className="w-5 h-5" />
                </div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  لا توجد أفلام مطابقة لبحثك
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5">
                  جرب تغيير التصنيف أو البحث بعنوان آخر.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMovieGenre('all');
                    setSearchInput('');
                    setDebouncedQuery('');
                    setPage(1);
                  }}
                  className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>عرض جميع الأفلام</span>
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
                  {moviesData.items.map((movie) => (
                    <MovieCard
                      key={movie.id}
                      movie={movie}
                      isActive={activeMovie?.movie.id === movie.id}
                      isLoadingStream={loadingMovieId === movie.id}
                      onSelect={handleSelectMovie}
                    />
                  ))}
                </div>

                {moviesData.totalPages > 1 && (
                  <div className="flex items-center justify-between gap-4 pt-4 border-t border-slate-200 dark:border-white/[0.08]">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => {
                        setPage((p) => Math.max(1, p - 1));
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-slate-300 dark:hover:border-white/[0.2] cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                      <span>الصفحة السابقة</span>
                    </button>

                    <span className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                      صفحة {moviesData.page} من {moviesData.totalPages.toLocaleString('en-US')}
                    </span>

                    <button
                      type="button"
                      disabled={page >= moviesData.totalPages}
                      onClick={() => {
                        setPage((p) => Math.min(moviesData.totalPages, p + 1));
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-slate-300 dark:hover:border-white/[0.2] cursor-pointer"
                    >
                      <span>الصفحة التالية</span>
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </>
            )
          ) : channelsLoading || metaLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5">
              {Array.from({ length: 12 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-[136px] rounded-xl bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.06] animate-pulse p-3.5 flex flex-col justify-between"
                >
                  <div className="h-12 w-16 rounded-lg bg-slate-200 dark:bg-white/[0.05]" />
                  <div className="space-y-2">
                    <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-white/[0.06]" />
                    <div className="h-3 w-1/2 rounded bg-slate-100 dark:bg-white/[0.04]" />
                  </div>
                </div>
              ))}
            </div>
          ) : channelsData.items.length === 0 ? (
            <div className="bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] rounded-xl py-16 px-6 text-center">
              <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] flex items-center justify-center mx-auto mb-3 text-slate-500 dark:text-slate-400">
                <Tv className="w-5 h-5" />
              </div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {showRecentOnly
                  ? 'لم تشاهد أي قناة بعد'
                  : activeTab === 'favorites'
                    ? 'قائمة المفضلة فارغة'
                    : 'لا توجد قنوات مطابقة لخيارات البحث'}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 max-w-md mx-auto">
                {showRecentOnly
                  ? 'اختر أي قناة من الدليل ليظهر سجل المشاهدة الخاص بك هنا.'
                  : activeTab === 'favorites'
                    ? 'اضغط على أيقونة القلب بجانب أي قناة لإضافتها هنا والوصول السريع إليها.'
                    : 'جرب إزالة بعض الفلاتر أو البحث باسم قناة آخر.'}
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>عرض جميع القنوات</span>
              </button>
            </div>
          ) : (
            <>
              <div
                className={
                  viewMode === 'grid'
                    ? 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5'
                    : 'space-y-2'
                }
              >
                {channelsData.items.map((channel) => (
                  <ChannelCard
                    key={channel.id}
                    channel={channel}
                    isActive={activeChannel?.id === channel.id}
                    isFavorite={favoriteSet.has(channel.id)}
                    viewMode={viewMode}
                    onSelect={handleSelectChannel}
                    onToggleFavorite={handleToggleFavorite}
                  />
                ))}
              </div>

              {channelsData.totalPages > 1 && (
                <div className="flex items-center justify-between gap-4 pt-4 border-t border-slate-200 dark:border-white/[0.08]">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => {
                      setPage((p) => Math.max(1, p - 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-slate-300 dark:hover:border-white/[0.2] cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                    <span>الصفحة السابقة</span>
                  </button>

                  <span className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                    صفحة {channelsData.page} من {channelsData.totalPages}
                  </span>

                  <button
                    type="button"
                    disabled={page >= channelsData.totalPages}
                    onClick={() => {
                      setPage((p) => Math.min(channelsData.totalPages, p + 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-slate-300 dark:hover:border-white/[0.2] cursor-pointer"
                  >
                    <span>الصفحة التالية</span>
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                </div>
              )}
            </>
          )}

          {/* Quiet Footer */}
          <footer className="pt-6 pb-4 border-t border-slate-200 dark:border-white/[0.06] flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
            <p>تلفاز العالم — القنوات التلفزيونية المباشرة، IPTV، أفلام يوتيوب والمباريات</p>
            {meta && (
              <p className="font-mono tabular-nums">
                {meta.totalChannels.toLocaleString('en-US')} قناة · {meta.totalStreams.toLocaleString('en-US')} مصدر بث
              </p>
            )}
          </footer>
        </main>
      </div>
    </div>
  );
}
