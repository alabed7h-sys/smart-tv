import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Globe2,
  LayoutGrid,
  List,
  Plus,
  RotateCcw,
  Search,
  Shuffle,
  Tv,
} from 'lucide-react';
import { ChannelCard } from './components/ChannelCard';
import { CountrySidebar } from './components/CountrySidebar';
import { IptvAccountModal } from './components/IptvAccountModal';
import { IptvSidebar } from './components/IptvSidebar';
import { TvPlayerStage } from './components/TvPlayerStage';
import type { CatalogMeta, ChannelsResponse, IptvAccount, TvChannel } from './types/tv';
import { deleteIptvAccount, loadIptvAccounts, saveIptvAccount } from './utils/iptvStorage';

type NavTab = 'all' | 'arab' | 'iptv' | 'favorites';

const FAVORITES_KEY = 'worldtv_favorites_v1';
const RECENT_KEY = 'worldtv_recent_v1';
const PAGE_SIZE = 48;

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

  const [activeChannel, setActiveChannel] = useState<TvChannel | null>(null);
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => readStoredIds(FAVORITES_KEY));
  const [recentIds, setRecentIds] = useState<string[]>(() => readStoredIds(RECENT_KEY));

  // IPTV Accounts state
  const [iptvAccounts, setIptvAccounts] = useState<IptvAccount[]>([]);
  const [activeIptvId, setActiveIptvId] = useState<string | null>(null);
  const [selectedIptvGroup, setSelectedIptvGroup] = useState<string>('all');
  const [isIptvModalOpen, setIsIptvModalOpen] = useState(false);
  const [refreshingAccountId, setRefreshingAccountId] = useState<string | null>(null);
  const [iptvNotice, setIptvNotice] = useState<string | null>(null);

  const playerTopRef = useRef<HTMLDivElement | null>(null);

  // Load saved IPTV accounts from IndexedDB on mount
  useEffect(() => {
    loadIptvAccounts().then((accounts) => {
      setIptvAccounts(accounts);
      if (accounts.length > 0) {
        setActiveIptvId(accounts[0].id);
      }
    });
  }, []);

  // Debounce channel search query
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

  const fetchMeta = useCallback(async () => {
    setMetaLoading(true);
    setMetaError(null);
    try {
      const res = await fetch('/api/meta');
      if (!res.ok) throw new Error('فشل تحميل بيانات الدول والتصنيفات');
      const data = (await res.json()) as CatalogMeta;
      setMeta(data);
    } catch (err) {
      setMetaError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم');
    } finally {
      setMetaLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMeta();
  }, [fetchMeta]);

  const activeIptvAccount = useMemo(
    () => iptvAccounts.find((a) => a.id === activeIptvId) || iptvAccounts[0] || null,
    [iptvAccounts, activeIptvId],
  );

  const allIptvChannelsById = useMemo(() => {
    const map = new Map<string, TvChannel>();
    for (const acc of iptvAccounts) {
      for (const ch of acc.channels) {
        map.set(ch.id, ch);
      }
    }
    return map;
  }, [iptvAccounts]);

  // Fetch public catalog channels when not in IPTV tab
  const fetchPublicChannels = useCallback(async () => {
    if (activeTab === 'iptv') {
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
      const publicIds = activeIdsList
        ? activeIdsList.filter((id) => !id.startsWith('iptv_'))
        : null;
      const iptvMatched = activeIdsList
        ? activeIdsList
            .map((id) => allIptvChannelsById.get(id))
            .filter((ch): ch is TvChannel => Boolean(ch))
        : [];

      let publicResponse: ChannelsResponse = { items: [], total: 0, page: 1, totalPages: 1 };

      if (!publicIds || publicIds.length > 0) {
        const params = new URLSearchParams();
        params.set('country', selectedCountry);
        params.set('category', selectedCategory);
        params.set('page', String(page));
        params.set('limit', String(PAGE_SIZE));
        if (debouncedQuery) params.set('q', debouncedQuery);
        if (hdOnly) params.set('hdOnly', 'true');
        if (httpsOnly) params.set('httpsOnly', 'true');
        if (publicIds) params.set('ids', publicIds.slice(0, 150).join(','));

        const res = await fetch(`/api/channels?${params.toString()}`);
        if (!res.ok) throw new Error('تعذر تحميل قائمة القنوات');
        publicResponse = (await res.json()) as ChannelsResponse;
      }

      if (activeIdsList && iptvMatched.length > 0) {
        const qLower = debouncedQuery.toLowerCase();
        const filteredIptv = iptvMatched.filter((ch) => {
          if (qLower && !ch.name.toLowerCase().includes(qLower)) return false;
          if (hdOnly && !ch.streams.some((s) => /720|1080|2160|4K|FHD|HD/i.test(s.quality || ''))) {
            return false;
          }
          return true;
        });
        const combined = [...filteredIptv, ...publicResponse.items];
        if (showRecentOnly) {
          const orderMap = new Map(recentIds.map((id, idx) => [id, idx]));
          combined.sort((a, b) => (orderMap.get(a.id) ?? 999) - (orderMap.get(b.id) ?? 999));
        }
        setChannelsData({
          items: combined,
          total: combined.length,
          page: 1,
          totalPages: 1,
        });
      } else {
        if (showRecentOnly && recentIds.length > 0) {
          const orderMap = new Map(recentIds.map((id, index) => [id, index]));
          publicResponse.items.sort(
            (a, b) => (orderMap.get(a.id) ?? 999) - (orderMap.get(b.id) ?? 999),
          );
        }
        setChannelsData(publicResponse);
      }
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
    debouncedQuery,
    hdOnly,
    httpsOnly,
    page,
    favoriteIds,
    recentIds,
    allIptvChannelsById,
  ]);

  useEffect(() => {
    fetchPublicChannels();
  }, [fetchPublicChannels]);

  // Client-side filtered view for IPTV tab
  const iptvFilteredView = useMemo<ChannelsResponse>(() => {
    if (activeTab !== 'iptv' || !activeIptvAccount) {
      return { items: [], total: 0, page: 1, totalPages: 1 };
    }
    const qLower = debouncedQuery.toLowerCase();
    const filtered = activeIptvAccount.channels.filter((ch) => {
      if (selectedIptvGroup !== 'all' && !ch.categories.includes(selectedIptvGroup)) {
        return false;
      }
      if (hdOnly && !ch.streams.some((s) => /720|1080|2160|4K|FHD|HD/i.test(s.quality || ''))) {
        return false;
      }
      if (httpsOnly && !ch.streams.some((s) => s.isHttps)) {
        return false;
      }
      if (qLower) {
        const matchName = ch.name.toLowerCase().includes(qLower);
        const matchGroup = ch.countryNameAr.toLowerCase().includes(qLower);
        if (!matchName && !matchGroup) return false;
      }
      return true;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * PAGE_SIZE;

    return {
      items: filtered.slice(start, start + PAGE_SIZE),
      total,
      page: safePage,
      totalPages,
    };
  }, [activeTab, activeIptvAccount, selectedIptvGroup, debouncedQuery, hdOnly, httpsOnly, page]);

  const displayedData = activeTab === 'iptv' ? iptvFilteredView : channelsData;

  const handleSelectChannel = useCallback((channel: TvChannel) => {
    setActiveChannel(channel);
    setRecentIds((prev) => [channel.id, ...prev.filter((id) => id !== channel.id)].slice(0, 40));
    if (window.innerWidth < 1024) {
      playerTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleToggleFavorite = useCallback((channelId: string) => {
    setFavoriteIds((prev) =>
      prev.includes(channelId) ? prev.filter((id) => id !== channelId) : [channelId, ...prev],
    );
  }, []);

  const handleRandomChannel = useCallback(async () => {
    if (activeTab === 'iptv' && iptvFilteredView.total > 0) {
      const pool = activeIptvAccount?.channels.filter((ch) =>
        selectedIptvGroup === 'all' ? true : ch.categories.includes(selectedIptvGroup),
      );
      if (pool && pool.length > 0) {
        const pick = pool[Math.floor(Math.random() * pool.length)];
        handleSelectChannel(pick);
        return;
      }
    }

    try {
      const params = new URLSearchParams();
      params.set('country', selectedCountry);
      params.set('category', selectedCategory);
      const res = await fetch(`/api/channels/random?${params.toString()}`);
      if (!res.ok) return;
      const channel = (await res.json()) as TvChannel;
      handleSelectChannel(channel);
    } catch {
      // Ignore transient error
    }
  }, [
    activeTab,
    iptvFilteredView.total,
    activeIptvAccount,
    selectedIptvGroup,
    selectedCountry,
    selectedCategory,
    handleSelectChannel,
  ]);

  const handleNextOrPrev = useCallback(
    (direction: 1 | -1) => {
      const list = displayedData.items;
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
    [displayedData.items, activeChannel, handleSelectChannel],
  );

  const handleNavTab = (tab: NavTab) => {
    setActiveTab(tab);
    setShowRecentOnly(false);
    setPage(1);
    setIptvNotice(null);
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

  const handleAccountAdded = async (account: IptvAccount) => {
    await saveIptvAccount(account);
    setIptvAccounts((prev) => [account, ...prev.filter((a) => a.id !== account.id)]);
    setActiveIptvId(account.id);
    setSelectedIptvGroup('all');
    setShowRecentOnly(false);
    setActiveTab('iptv');
    setPage(1);
    setIptvNotice(
      `تمت إضافة "${account.name}" بنجاح (${account.channels.length.toLocaleString('en-US')} قناة).`,
    );
  };

  const handleRefreshAccount = async (account: IptvAccount) => {
    if (!account.m3uUrl) return;
    setRefreshingAccountId(account.id);
    setIptvNotice(null);
    try {
      const res = await fetch('/api/iptv/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: account.m3uUrl, accountId: account.id }),
      });
      const data = (await res.json()) as {
        error?: string;
        channels?: TvChannel[];
        groups?: IptvAccount['groups'];
      };
      if (!res.ok || !data.channels || !data.groups) {
        throw new Error(data.error || 'تعذر تحديث قائمة الاشتراك');
      }
      const updated: IptvAccount = {
        ...account,
        updatedAt: new Date().toISOString(),
        channels: data.channels,
        groups: data.groups,
      };
      await saveIptvAccount(updated);
      setIptvAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setIptvNotice(
        `تم تحديث "${updated.name}" (${updated.channels.length.toLocaleString('en-US')} قناة).`,
      );
    } catch (err) {
      setIptvNotice(err instanceof Error ? err.message : 'تعذر تحديث الاشتراك.');
    } finally {
      setRefreshingAccountId(null);
    }
  };

  const handleDeleteAccount = async (accountId: string) => {
    await deleteIptvAccount(accountId);
    setIptvAccounts((prev) => {
      const next = prev.filter((a) => a.id !== accountId);
      if (activeIptvId === accountId) {
        setActiveIptvId(next[0]?.id ?? null);
        setSelectedIptvGroup('all');
      }
      return next;
    });
  };

  const resetFilters = () => {
    setActiveTab('all');
    setShowRecentOnly(false);
    setSelectedCountry('ALL');
    setSelectedCategory('all');
    setSelectedIptvGroup('all');
    setSearchInput('');
    setDebouncedQuery('');
    setHdOnly(false);
    setHttpsOnly(false);
    setPage(1);
    setIptvNotice(null);
  };

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const activeSectionTitle = useMemo(() => {
    if (showRecentOnly) return 'المشاهدة مؤخراً';
    if (activeTab === 'favorites') return 'القنوات المفضلة';
    if (activeTab === 'iptv') {
      if (!activeIptvAccount) return 'قوائم IPTV الخاصة';
      return selectedIptvGroup === 'all'
        ? activeIptvAccount.name
        : `${activeIptvAccount.name} · ${selectedIptvGroup}`;
    }
    if (selectedCountry === 'ALL') return 'جميع دول العالم';
    if (selectedCountry === 'ARAB') return 'الدول العربية';
    const found = meta?.countries.find((c) => c.code === selectedCountry);
    return found ? `${found.flag} ${found.nameAr}` : selectedCountry;
  }, [showRecentOnly, activeTab, activeIptvAccount, selectedIptvGroup, selectedCountry, meta?.countries]);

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
            onClick={() => handleNavTab('iptv')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'iptv' && !showRecentOnly
                ? 'text-white border-amber-500'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            قوائم IPTV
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
          <button
            type="button"
            onClick={handleRandomChannel}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Shuffle className="w-3.5 h-3.5" />
            <span>قناة عشوائية</span>
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex-1 flex min-w-0">
        {/* Contextual Sidebar: IPTV Bouquets or World Countries */}
        {activeTab === 'iptv' ? (
          <IptvSidebar
            accounts={iptvAccounts}
            activeAccount={activeIptvAccount}
            selectedGroup={selectedIptvGroup}
            onSelectAccount={(id) => {
              setActiveIptvId(id);
              setSelectedIptvGroup('all');
              setPage(1);
            }}
            onSelectGroup={(groupId) => {
              setSelectedIptvGroup(groupId);
              setPage(1);
            }}
            onAddAccount={() => setIsIptvModalOpen(true)}
            onRefreshAccount={handleRefreshAccount}
            onDeleteAccount={handleDeleteAccount}
            refreshingAccountId={refreshingAccountId}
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
          {/* Live TV Player Stage */}
          <div ref={playerTopRef}>
            <TvPlayerStage
              channel={activeChannel}
              isFavorite={activeChannel ? favoriteSet.has(activeChannel.id) : false}
              onToggleFavorite={handleToggleFavorite}
              onNextChannel={() => handleNextOrPrev(1)}
              onPrevChannel={() => handleNextOrPrev(-1)}
              onRandomChannel={handleRandomChannel}
            />
          </div>

          {/* Mobile Quick Nav Strip */}
          <div className="flex md:hidden items-center gap-1.5 overflow-x-auto pb-1">
            {(
              [
                ['all', 'جميع القنوات'],
                ['arab', 'الدول العربية'],
                ['iptv', 'قوائم IPTV'],
                ['favorites', 'المفضلة'],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => handleNavTab(tabId)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === tabId && !showRecentOnly
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-[#11151C] text-slate-300 border border-white/[0.08]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* IPTV Import Notification */}
          {iptvNotice && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-amber-200">
              <span>{iptvNotice}</span>
              <button
                type="button"
                onClick={() => setIptvNotice(null)}
                className="text-amber-300 hover:text-white shrink-0 cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          )}

          {/* Directory Controls & Search Toolbar */}
          <section aria-label="تصفية القنوات" className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              {/* Context Heading & Count */}
              <div className="flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={() => setIsMobileSidebarOpen(true)}
                  className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#151A24] border border-white/[0.1] text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Globe2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>{activeTab === 'iptv' ? 'الاشتراكات والباقات' : 'اختر الدولة'}</span>
                </button>

                <div>
                  <h2 className="font-display text-lg sm:text-xl font-semibold text-white">
                    {activeSectionTitle}
                  </h2>
                  <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                    {channelsLoading && activeTab !== 'iptv'
                      ? 'جاري تحميل القنوات...'
                      : `${displayedData.total.toLocaleString('en-US')} قناة متاحة`}
                    {activeTab !== 'iptv' && meta && !channelsLoading
                      ? ` · من إجمالي ${meta.countries.length.toLocaleString('en-US')} دولة`
                      : ''}
                  </p>
                </div>
              </div>

              {/* Search + Add IPTV + Quality Filters + View Toggle */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 sm:flex-initial sm:w-60">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={
                      activeTab === 'iptv'
                        ? 'ابحث باسم القناة أو الباقة...'
                        : 'ابحث باسم القناة أو الدولة...'
                    }
                    className="w-full bg-[#11151C] border border-white/[0.09] rounded-lg pr-9 pl-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500/60"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setIsIptvModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161C27] border border-amber-500/35 text-amber-300 hover:bg-amber-500/15 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة اشتراك IPTV</span>
                </button>

                {activeTab !== 'iptv' && (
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
                )}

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

                {activeTab !== 'iptv' && (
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
                )}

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
              </div>
            </div>

            {/* Category / Bouquet Filter Tabs */}
            {activeTab === 'iptv' ? (
              activeIptvAccount && activeIptvAccount.groups.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedIptvGroup('all');
                      setPage(1);
                    }}
                    className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedIptvGroup === 'all'
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'bg-[#11151C] text-slate-300 border border-white/[0.08] hover:border-white/[0.2]'
                    }`}
                  >
                    جميع الباقات
                  </button>
                  {activeIptvAccount.groups.slice(0, 40).map((group) => {
                    const active = selectedIptvGroup === group.id;
                    return (
                      <button
                        key={group.id}
                        type="button"
                        onClick={() => {
                          setSelectedIptvGroup(group.id);
                          setPage(1);
                        }}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'bg-[#11151C] text-slate-300 border border-white/[0.08] hover:border-white/[0.2]'
                        }`}
                      >
                        <span>{group.name}</span>
                        <span
                          className={`font-mono tabular-nums text-[11px] ${
                            active ? 'text-slate-900/80' : 'text-slate-500'
                          }`}
                        >
                          {group.channelCount.toLocaleString('en-US')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )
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
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'bg-[#11151C] text-slate-300 border border-white/[0.08] hover:border-white/[0.2]'
                      }`}
                    >
                      <span>{cat.nameAr}</span>
                      <span
                        className={`font-mono tabular-nums text-[11px] ${
                          active ? 'text-slate-900/80' : 'text-slate-500'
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

          {/* Error Banner */}
          {activeTab !== 'iptv' && (metaError || channelsError) && (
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

          {/* Channels Grid / List */}
          {activeTab !== 'iptv' && (channelsLoading || metaLoading) ? (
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
          ) : activeTab === 'iptv' && !activeIptvAccount ? (
            <div className="bg-[#11151C] border border-white/[0.08] rounded-xl py-16 px-6 text-center">
              <div className="w-12 h-12 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mx-auto mb-3 text-amber-400">
                <Tv className="w-5 h-5" />
              </div>
              <h3 className="font-display text-base font-semibold text-white">
                لم تضف أي اشتراك IPTV بعد
              </h3>
              <p className="text-xs text-slate-400 mt-1.5 max-w-md mx-auto leading-relaxed">
                أضف رابط M3U / M3U8 الخاص باشتراكك أو بيانات Xtream Codes أو ارفع ملف M3U من جهازك لتصفح ومشاهدة قنواتك مصنفة حسب الباقات.
              </p>
              <button
                type="button"
                onClick={() => setIsIptvModalOpen(true)}
                className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة اشتراك IPTV الآن</span>
              </button>
            </div>
          ) : displayedData.items.length === 0 ? (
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
                {displayedData.items.map((channel) => (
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
              {displayedData.totalPages > 1 && (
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
                    صفحة {displayedData.page} من {displayedData.totalPages}
                  </span>

                  <button
                    type="button"
                    disabled={page >= displayedData.totalPages}
                    onClick={() => {
                      setPage((p) => Math.min(displayedData.totalPages, p + 1));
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
            <p>تلفاز العالم — دليل القنوات التلفزيونية المجانية واشتراكات IPTV</p>
            {meta && (
              <p className="font-mono tabular-nums">
                {meta.totalChannels.toLocaleString('en-US')} قناة · {meta.totalStreams.toLocaleString('en-US')} مصدر بث
              </p>
            )}
          </footer>
        </main>
      </div>

      {/* Add IPTV Account Modal */}
      <IptvAccountModal
        isOpen={isIptvModalOpen}
        onClose={() => setIsIptvModalOpen(false)}
        onAccountAdded={handleAccountAdded}
      />
    </div>
  );
}
