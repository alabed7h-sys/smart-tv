import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Film,
  Globe2,
  LayoutGrid,
  List,
  RefreshCw,
  RotateCcw,
  Search,
  Shuffle,
  Trophy,
  Tv,
} from 'lucide-react';
import { ChannelCard } from './components/ChannelCard';
import { CountrySidebar } from './components/CountrySidebar';
import { LeagueSidebar } from './components/LeagueSidebar';
import { MatchCard } from './components/MatchCard';
import { MovieCard } from './components/MovieCard';
import { MOVIE_GENRES, MovieGenreSidebar } from './components/MovieGenreSidebar';
import { TvPlayerStage } from './components/TvPlayerStage';
import type { ActiveMoviePlayback } from './components/TvPlayerStage';
import type {
  CatalogMeta,
  ChannelsResponse,
  FreeMovie,
  MatchesResponse,
  MoviesResponse,
  MovieStreamInfo,
  TvChannel,
} from './types/tv';

type NavTab = 'all' | 'arab' | 'movies' | 'matches' | 'favorites';
type RatingFilter = 'all' | 'movies_clips' | 'geo_restricted';
type MatchDatePreset = 'yesterday' | 'today' | 'tomorrow' | 'after_tomorrow' | 'week';
type MatchStatusFilter = 'all' | 'live' | 'upcoming' | 'finished';

const FAVORITES_KEY = 'worldtv_favorites_v1';
const RECENT_KEY = 'worldtv_recent_v1';
const PAGE_SIZE = 48;
const MOVIES_PAGE_SIZE = 60;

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

export default function App() {
  const [meta, setMeta] = useState<CatalogMeta | null>(null);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('all');
  const [showRecentOnly, setShowRecentOnly] = useState(false);
  const [selectedCountry, setSelectedCountry] = useState<string>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [contentRatingFilter, setContentRatingFilter] = useState<RatingFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [hdOnly, setHdOnly] = useState(false);
  const [httpsOnly, setHttpsOnly] = useState(false);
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

  // Free Movies State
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

  const [activeChannel, setActiveChannel] = useState<TvChannel | null>(null);
  const [activeMovie, setActiveMovie] = useState<ActiveMoviePlayback | null>(null);
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() =>
    readStoredIds(FAVORITES_KEY).filter((id) => !id.startsWith('iptv_')),
  );
  const [recentIds, setRecentIds] = useState<string[]>(() =>
    readStoredIds(RECENT_KEY).filter((id) => !id.startsWith('iptv_')),
  );
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const playerTopRef = useRef<HTMLDivElement | null>(null);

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

  // Fetch Free Movies when in movies tab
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
        throw new Error(data.error || 'تعذر تحميل الأفلام المجانية');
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

  // Fetch public catalog channels when in TV / Arab / Favorites tabs
  const fetchPublicChannels = useCallback(async () => {
    if (activeTab === 'movies' || activeTab === 'matches') {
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
      if (debouncedQuery) params.set('q', debouncedQuery);
      if (hdOnly) params.set('hdOnly', 'true');
      if (httpsOnly) params.set('httpsOnly', 'true');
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
    contentRatingFilter,
    debouncedQuery,
    hdOnly,
    httpsOnly,
    page,
    favoriteIds,
    recentIds,
  ]);

  useEffect(() => {
    fetchPublicChannels();
  }, [fetchPublicChannels]);

  const handleSelectChannel = useCallback((channel: TvChannel) => {
    setActiveMovie(null);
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
      setActiveMovie({ movie, stream: data });
      playerTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      setNoticeMessage(err instanceof Error ? err.message : 'تعذر تجهيز رابط الفيلم.');
    } finally {
      setLoadingMovieId(null);
    }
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
        // Ignore transient network errors while reporting broken stream
      }
    },
    [fetchMeta],
  );

  const handleRandomChannel = useCallback(async () => {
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
      const res = await fetch(`/api/channels/random?${params.toString()}`);
      if (!res.ok) return;
      const channel = (await res.json()) as TvChannel;
      handleSelectChannel(channel);
    } catch {
      // Ignore transient error
    }
  }, [
    activeTab,
    moviesData.items,
    handleSelectMovie,
    selectedCountry,
    selectedCategory,
    contentRatingFilter,
    handleSelectChannel,
  ]);

  const handleNextOrPrev = useCallback(
    (direction: 1 | -1) => {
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
    [channelsData.items, activeChannel, handleSelectChannel],
  );

  const handleNavTab = (tab: NavTab) => {
    setActiveTab(tab);
    setShowRecentOnly(false);
    setPage(1);
    setNoticeMessage(null);
    if (tab === 'arab') {
      setSelectedCountry('ARAB');
    } else if (tab === 'all') {
      setSelectedCountry('ALL');
    }
  };

  const handleSelectCountry = (code: string) => {
    setSelectedCountry(code);
    setShowRecentOnly(false);
    setPage(1);
    if (code === 'ARAB') {
      setActiveTab('arab');
    } else {
      setActiveTab('all');
    }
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
    setSelectedMovieGenre('all');
    setContentRatingFilter('all');
    setSearchInput('');
    setDebouncedQuery('');
    setHdOnly(false);
    setHttpsOnly(false);
    setPage(1);
    setNoticeMessage(null);
  };

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const activeSectionTitle = useMemo(() => {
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
    if (selectedCountry === 'ARAB') return 'الدول العربية';
    const found = meta?.countries.find((c) => c.code === selectedCountry);
    return found ? `${found.flag} ${found.nameAr}` : selectedCountry;
  }, [activeTab, selectedLeague, matchesData?.leagues, selectedMovieGenre, showRecentOnly, selectedCountry, meta?.countries]);

  const totalMatchesAcrossLeagues = useMemo(() => {
    if (!matchesData?.leagues) return 0;
    return matchesData.leagues.reduce((sum, l) => sum + l.matchCount, 0);
  }, [matchesData?.leagues]);

  return (
    <div className="min-h-screen flex flex-col bg-[#090B0F] text-slate-100">
      {/* Top Bar: Strict 3-Zone Contract */}
      <header className="sticky top-0 z-40 h-[61px] bg-[#090B0F]/95 backdrop-blur-md border-b border-white/[0.08] px-4 sm:px-6 flex items-center justify-between gap-8">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={resetFilters}
          className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          تلفاز العالم
        </button>

        {/* Zone 2: 4 Single-line Navigation Links */}
        <nav
          aria-label="التنقل الرئيسي"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          <button
            type="button"
            onClick={() => handleNavTab('all')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'all' && !showRecentOnly
                ? 'text-white border-amber-500'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            جميع القنوات
          </button>
          <button
            type="button"
            onClick={() => handleNavTab('arab')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'arab' && !showRecentOnly
                ? 'text-white border-amber-500'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            الدول العربية
          </button>
          <button
            type="button"
            onClick={() => handleNavTab('movies')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'movies'
                ? 'text-sky-300 border-sky-400'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            أفلام يوتيوب
          </button>
          <button
            type="button"
            onClick={() => handleNavTab('matches')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'matches'
                ? 'text-emerald-300 border-emerald-400'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            مواعيد المباريات
          </button>
          <button
            type="button"
            onClick={() => handleNavTab('favorites')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'favorites' && !showRecentOnly
                ? 'text-white border-amber-500'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            المفضلة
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
        {activeTab === 'matches' ? (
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
          {/* Live TV / Movie Player Stage (hidden on Matches tab unless actively playing media) */}
          {(activeTab !== 'matches' || activeChannel || activeMovie) && (
            <div ref={playerTopRef}>
              <TvPlayerStage
                channel={activeChannel}
                activeMovie={activeMovie}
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
                ['all', 'جميع القنوات'],
                ['arab', 'الدول العربية'],
                ['movies', 'أفلام يوتيوب'],
                ['matches', 'مواعيد المباريات'],
                ['favorites', 'المفضلة'],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => handleNavTab(tabId)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === tabId && !showRecentOnly
                    ? tabId === 'matches'
                      ? 'bg-emerald-500 text-slate-950 font-semibold'
                      : 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-[#11151C] text-slate-300 border border-white/[0.08]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Notice Banner */}
          {noticeMessage && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-amber-200">
              <span>{noticeMessage}</span>
              <button
                type="button"
                onClick={() => setNoticeMessage(null)}
                className="text-amber-300 hover:text-white shrink-0 cursor-pointer"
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
                  className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#151A24] border border-white/[0.1] text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {activeTab === 'matches' ? (
                    <Trophy className="w-3.5 h-3.5 text-emerald-400" />
                  ) : activeTab === 'movies' ? (
                    <Film className="w-3.5 h-3.5 text-sky-400" />
                  ) : (
                    <Globe2 className="w-3.5 h-3.5 text-amber-400" />
                  )}
                  <span>
                    {activeTab === 'matches'
                      ? 'اختر البطولة'
                      : activeTab === 'movies'
                        ? 'أقسام أفلام يوتيوب'
                        : 'اختر الدولة'}
                  </span>
                </button>

                <div>
                  <h2 className="font-display text-lg sm:text-xl font-semibold text-white">
                    {activeSectionTitle}
                  </h2>
                  <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                    {activeTab === 'matches'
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
                    {activeTab !== 'movies' && activeTab !== 'matches' && meta && !channelsLoading
                      ? ` · من إجمالي ${meta.countries.length.toLocaleString('en-US')} دولة`
                      : ''}
                  </p>
                </div>
              </div>

              {/* Search + Action Filters */}
              <div className="flex flex-wrap items-center gap-2">
                {activeTab === 'matches' && (
                  <div className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[#0E1815] border border-emerald-500/30 text-xs text-emerald-300 whitespace-nowrap shrink-0">
                    <Clock className="w-3.5 h-3.5 text-emerald-400" />
                    <span>توقيت مكة الآن:</span>
                    <span className="font-mono tabular-nums font-semibold text-white">
                      {meccaClock}
                    </span>
                  </div>
                )}

                <div className="relative flex-1 sm:flex-initial sm:w-60">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={
                      activeTab === 'matches'
                        ? 'ابحث بالفريق أو القناة الناقلة...'
                        : activeTab === 'movies'
                          ? 'ابحث عن فيلم على يوتيوب...'
                          : 'ابحث باسم القناة أو الدولة...'
                    }
                    className="w-full bg-[#11151C] border border-white/[0.09] rounded-lg pr-9 pl-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500/60"
                  />
                </div>

                {activeTab !== 'movies' && activeTab !== 'matches' && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setShowRecentOnly((v) => !v);
                        setPage(1);
                      }}
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        showRecentOnly
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                          : 'bg-[#11151C] text-slate-300 border-white/[0.08] hover:border-white/[0.2]'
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
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                          : 'bg-[#11151C] text-slate-300 border-white/[0.08] hover:border-white/[0.2]'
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
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                          : 'bg-[#11151C] text-slate-300 border-white/[0.08] hover:border-white/[0.2]'
                      }`}
                    >
                      بث مباشر سريع
                    </button>

                    <div className="flex items-center p-1 bg-[#11151C] border border-white/[0.08] rounded-lg">
                      <button
                        type="button"
                        onClick={() => setViewMode('grid')}
                        aria-label="عرض شبكي"
                        className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                          viewMode === 'grid'
                            ? 'bg-white/10 text-white'
                            : 'text-slate-400 hover:text-white'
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
                            ? 'bg-white/10 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        <List className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Content Classification Bar + Color Key */}
            {activeTab !== 'movies' && activeTab !== 'matches' && (
              <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-3.5 rounded-xl bg-[#0E1218] border border-white/[0.07]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-slate-400 ml-1 whitespace-nowrap">تصنيف المحتوى:</span>
                  <button
                    type="button"
                    onClick={() => handleRatingFilterChange('all')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      contentRatingFilter === 'all'
                        ? 'bg-white/15 text-white'
                        : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
                    }`}
                  >
                    الكل
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRatingFilterChange('movies_clips')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      contentRatingFilter === 'movies_clips'
                        ? 'bg-sky-500/20 text-sky-300 border-sky-400/60 font-semibold'
                        : 'bg-[#0E1821] text-sky-300/85 border-sky-500/30 hover:border-sky-400/55'
                    }`}
                  >
                    قنوات أفلام ومقاطع
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRatingFilterChange('geo_restricted')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      contentRatingFilter === 'geo_restricted'
                        ? 'bg-violet-500/20 text-violet-200 border-violet-400/65 font-semibold'
                        : 'bg-[#141122] text-violet-300/90 border-violet-500/30 hover:border-violet-400/60'
                    }`}
                  >
                    مشفرة إقليمياً (مفتوحة بدول أخرى)
                  </button>
                </div>

                <span className="text-[11px] text-slate-500">
                  تمييز الألوان: <span className="text-sky-400">سماوي للأفلام والمقاطع</span> ·{' '}
                  <span className="text-violet-400">بنفسجي للمشفرة إقليمياً والمفتوحة ببعض الدول</span>
                </span>
              </div>
            )}

            {/* Matches Date / Status / League Filter Bars */}
            {activeTab === 'matches' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-3.5 rounded-xl bg-[#0E1218] border border-white/[0.07]">
                  {/* Date Presets */}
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
                            : 'bg-[#11151C] text-slate-300 border border-white/[0.08] hover:border-emerald-400/45'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* Status Filter */}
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
                            ? 'bg-white/15 text-white font-semibold'
                            : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Quick League Filter Tabs */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => setSelectedLeague('all')}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedLeague === 'all'
                        ? 'bg-emerald-500 text-slate-950 font-semibold'
                        : 'bg-[#11151C] text-slate-300 border border-white/[0.08] hover:border-emerald-400/45'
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
                            : 'bg-[#11151C] text-slate-300 border border-white/[0.08] hover:border-emerald-400/45'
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
                          : 'bg-[#11151C] text-slate-300 border border-white/[0.08] hover:border-sky-400/40'
                      }`}
                    >
                      {genre.label}
                    </button>
                  );
                })}
              </div>
            ) : (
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
                      : 'bg-[#11151C] text-slate-300 border border-white/[0.08] hover:border-white/[0.2]'
                  }`}
                >
                  جميع التصنيفات
                </button>

                {meta?.categories.map((cat) => {
                  const active = selectedCategory === cat.id;
                  const isGeoCat = cat.id === 'geo_restricted';
                  const isBeinCat = cat.id === 'bein_sports';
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
                          ? isBeinCat
                            ? 'bg-emerald-500 text-slate-950 font-semibold'
                            : isGeoCat
                              ? 'bg-violet-500 text-white font-semibold'
                              : 'bg-amber-500 text-slate-950 font-semibold'
                          : isBeinCat
                            ? 'bg-[#0D1E19] text-emerald-300 border border-emerald-500/40 hover:border-emerald-400/70'
                            : isGeoCat
                              ? 'bg-[#141122] text-violet-300 border border-violet-500/35 hover:border-violet-400/60'
                              : 'bg-[#11151C] text-slate-300 border border-white/[0.08] hover:border-white/[0.2]'
                      }`}
                    >
                      <span>{cat.nameAr}</span>
                      <span
                        className={`font-mono tabular-nums text-[11px] ${
                          active
                            ? isGeoCat
                              ? 'text-violet-100'
                              : 'text-slate-900/80'
                            : isBeinCat
                              ? 'text-emerald-300/80'
                              : isGeoCat
                                ? 'text-violet-300/75'
                                : 'text-slate-500'
                        }`}
                      >
                        {cat.channelCount.toLocaleString('en-US')}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Error Banners */}
          {activeTab === 'matches' && matchesError && (
            <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-rose-200">
                  تعذر جلب مواعيد المباريات
                </h3>
                <p className="text-xs text-rose-300/80 mt-1">{matchesError}</p>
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
                <h3 className="font-display text-sm font-semibold text-rose-200">
                  تعذر جلب أفلام يوتيوب
                </h3>
                <p className="text-xs text-rose-300/80 mt-1">{moviesError}</p>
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

          {activeTab !== 'movies' && activeTab !== 'matches' && (metaError || channelsError) && (
            <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-rose-200">
                  تعذر جلب قائمة القنوات
                </h3>
                <p className="text-xs text-rose-300/80 mt-1">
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

          {/* Content Grid / List */}
          {activeTab === 'matches' ? (
            matchesLoading ? (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-[146px] rounded-xl bg-[#11151C] border border-white/[0.06] animate-pulse p-4 flex flex-col justify-between"
                  >
                    <div className="h-3 w-1/3 rounded bg-white/[0.06]" />
                    <div className="h-8 w-full rounded bg-white/[0.05]" />
                    <div className="h-3 w-1/2 rounded bg-white/[0.04]" />
                  </div>
                ))}
              </div>
            ) : !matchesData || matchesData.items.length === 0 ? (
              <div className="bg-[#11151C] border border-white/[0.08] rounded-xl py-16 px-6 text-center">
                <div className="w-12 h-12 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto mb-3 text-emerald-400">
                  <Trophy className="w-5 h-5" />
                </div>
                <h3 className="font-display text-base font-semibold text-white">
                  لا توجد مباريات مجدولة ضمن هذا الفلتر حالياً
                </h3>
                <p className="text-xs text-slate-400 mt-1.5 max-w-md mx-auto">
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
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors cursor-pointer"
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
                    isLoadingChannel={loadingChannelId === match.matchedChannel?.id}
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
                    className="h-[268px] rounded-xl bg-[#0E1821] border border-sky-500/20 animate-pulse overflow-hidden"
                  >
                    <div className="aspect-video bg-white/[0.05]" />
                    <div className="p-3.5 space-y-2">
                      <div className="h-4 w-3/4 rounded bg-white/[0.06]" />
                      <div className="h-3 w-full rounded bg-white/[0.04]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : moviesData.items.length === 0 ? (
              <div className="bg-[#11151C] border border-white/[0.08] rounded-xl py-16 px-6 text-center">
                <div className="w-12 h-12 rounded-full bg-sky-500/10 border border-sky-500/30 flex items-center justify-center mx-auto mb-3 text-sky-400">
                  <Film className="w-5 h-5" />
                </div>
                <h3 className="font-display text-base font-semibold text-white">
                  لا توجد أفلام مطابقة لبحثك
                </h3>
                <p className="text-xs text-slate-400 mt-1.5">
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
                  <div className="flex items-center justify-between gap-4 pt-4 border-t border-white/[0.08]">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => {
                        setPage((p) => Math.max(1, p - 1));
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#11151C] border border-white/[0.08] text-xs font-medium text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-white/[0.2] cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                      <span>الصفحة السابقة</span>
                    </button>

                    <span className="text-xs text-slate-400 font-mono tabular-nums">
                      صفحة {moviesData.page} من {moviesData.totalPages.toLocaleString('en-US')}
                    </span>

                    <button
                      type="button"
                      disabled={page >= moviesData.totalPages}
                      onClick={() => {
                        setPage((p) => Math.min(moviesData.totalPages, p + 1));
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#11151C] border border-white/[0.08] text-xs font-medium text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-white/[0.2] cursor-pointer"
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
                  className="h-[136px] rounded-xl bg-[#11151C] border border-white/[0.06] animate-pulse p-3.5 flex flex-col justify-between"
                >
                  <div className="h-12 w-16 rounded-lg bg-white/[0.05]" />
                  <div className="space-y-2">
                    <div className="h-4 w-3/4 rounded bg-white/[0.06]" />
                    <div className="h-3 w-1/2 rounded bg-white/[0.04]" />
                  </div>
                </div>
              ))}
            </div>
          ) : channelsData.items.length === 0 ? (
            <div className="bg-[#11151C] border border-white/[0.08] rounded-xl py-16 px-6 text-center">
              <div className="w-12 h-12 rounded-full bg-white/[0.04] border border-white/[0.08] flex items-center justify-center mx-auto mb-3 text-slate-400">
                <Tv className="w-5 h-5" />
              </div>
              <h3 className="font-display text-base font-semibold text-white">
                {showRecentOnly
                  ? 'لم تشاهد أي قناة بعد'
                  : activeTab === 'favorites'
                    ? 'قائمة المفضلة فارغة'
                    : 'لا توجد قنوات مطابقة لخيارات البحث'}
              </h3>
              <p className="text-xs text-slate-400 mt-1.5 max-w-md mx-auto">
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

              {/* Pagination */}
              {channelsData.totalPages > 1 && (
                <div className="flex items-center justify-between gap-4 pt-4 border-t border-white/[0.08]">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => {
                      setPage((p) => Math.max(1, p - 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#11151C] border border-white/[0.08] text-xs font-medium text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-white/[0.2] cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                    <span>الصفحة السابقة</span>
                  </button>

                  <span className="text-xs text-slate-400 font-mono tabular-nums">
                    صفحة {channelsData.page} من {channelsData.totalPages}
                  </span>

                  <button
                    type="button"
                    disabled={page >= channelsData.totalPages}
                    onClick={() => {
                      setPage((p) => Math.min(channelsData.totalPages, p + 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#11151C] border border-white/[0.08] text-xs font-medium text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-white/[0.2] cursor-pointer"
                  >
                    <span>الصفحة التالية</span>
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                </div>
              )}
            </>
          )}

          {/* Quiet Footer */}
          <footer className="pt-6 pb-4 border-t border-white/[0.06] flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
            <p>تلفاز العالم — القنوات التلفزيونية المجانية وأفلام يوتيوب حول العالم</p>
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
