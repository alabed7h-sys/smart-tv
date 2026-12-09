import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  BookmarkCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  KeyRound,
  Layers,
  Loader2,
  LogOut,
  MonitorPlay,
  Play,
  RotateCcw,
  Save,
  Server,
  Star,
  Trash2,
  Tv,
  User,
  X,
} from 'lucide-react';
import type {
  ActiveIptvPlayback,
  IptvAccountStatus,
  IptvCategory,
  IptvEpisode,
  IptvItem,
  IptvItemsResponse,
  IptvMediaType,
  IptvSeriesDetails,
} from '../types/tv';

interface IptvCardProps {
  item: IptvItem;
  isActive: boolean;
  onSelect: (item: IptvItem) => void;
}

function IptvCard({ item, isActive, onSelect }: IptvCardProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const isLive = item.mediaType === 'live';
  const isSeries = item.mediaType === 'series';

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(item)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(item);
        }
      }}
      className={`group flex flex-col overflow-hidden rounded-xl border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
        isActive
          ? 'bg-indigo-50 dark:bg-indigo-500/14 border-indigo-500 dark:border-indigo-400/70'
          : 'bg-white dark:bg-[#0F141D] border-slate-200 dark:border-white/[0.07] hover:border-indigo-400 dark:hover:border-indigo-400/45 hover:bg-slate-50/70 dark:hover:bg-[#131925]'
      }`}
    >
      {/* Visual Artwork / Logo Header */}
      <div
        className={`relative w-full overflow-hidden border-b border-slate-200 dark:border-white/[0.06] ${
          isLive ? 'h-28 bg-slate-800 dark:bg-[#090C12] flex items-center justify-center p-4' : 'aspect-[16/10] bg-slate-900 dark:bg-[#080B10]'
        }`}
      >
        {item.poster && !imgFailed ? (
          <img
            src={item.poster}
            alt={item.title}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={() => setImgFailed(true)}
            className={
              isLive
                ? 'max-h-full max-w-full object-contain transition-transform duration-200 group-hover:scale-105'
                : 'h-full w-full object-cover transition-transform duration-200 group-hover:scale-105'
            }
          />
        ) : (
          <div className="h-full w-full flex flex-col items-center justify-center p-3 text-center bg-gradient-to-br from-slate-700 to-slate-900 dark:from-[#141A26] dark:to-[#090C12]">
            {isLive ? (
              <Tv className="w-7 h-7 text-indigo-300/80 dark:text-indigo-400/65" />
            ) : isSeries ? (
              <Clapperboard className="w-7 h-7 text-indigo-300/80 dark:text-indigo-400/65" />
            ) : (
              <Film className="w-7 h-7 text-indigo-300/80 dark:text-indigo-400/65" />
            )}
          </div>
        )}
        {!isLive && (
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
        )}
      </div>

      {/* Info Body */}
      <div className="flex-1 p-3.5 flex flex-col justify-between gap-2.5">
        <div className="min-w-0 space-y-1">
          <h3
            dir="auto"
            className="font-display text-sm font-semibold text-slate-900 dark:text-white line-clamp-2 leading-snug group-hover:text-indigo-700 dark:group-hover:text-indigo-200 transition-colors"
          >
            {item.title}
          </h3>
          <p dir="auto" className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {item.categoryName}
            {item.year ? ` · ${item.year}` : ''}
            {item.rating ? ` · ★ ${item.rating}` : ''}
          </p>
        </div>

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-white/[0.06] text-[11px] text-slate-500 dark:text-slate-400">
          <span className="font-mono uppercase text-slate-500 dark:text-slate-400">
            {isSeries ? 'حلقات' : item.extension}
          </span>
          <span className="inline-flex items-center gap-1 font-medium text-indigo-600 dark:text-indigo-300 group-hover:text-indigo-700 dark:group-hover:text-indigo-200">
            <Play className="w-3 h-3" />
            <span>
              {isSeries ? 'عرض الحلقات' : isActive ? 'يعمل الآن' : 'تشغيل'}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}

interface IptvWorkspaceProps {
  status: IptvAccountStatus;
  statusLoading: boolean;
  savedHint?: { serverUrl: string; username: string } | null;
  mediaType: IptvMediaType;
  categories: IptvCategory[];
  selectedCategory: string;
  itemsData: IptvItemsResponse;
  itemsLoading: boolean;
  itemsError: string | null;
  page: number;
  activePlayback: ActiveIptvPlayback | null;
  selectedSeries: IptvSeriesDetails | null;
  loadingSeries: boolean;
  isAccountModalOpen: boolean;
  onCloseAccountModal: () => void;
  onConnect: (
    serverUrl: string,
    username: string,
    password: string,
    remember: boolean,
  ) => Promise<string | null>;
  onSaveCredentials: () => Promise<string | null>;
  onForgetCredentials: () => Promise<void>;
  onDisconnect: () => Promise<void>;
  onSelectCategory: (categoryId: string) => void;
  onSelectItem: (item: IptvItem) => void;
  onCloseSeries: () => void;
  onSelectEpisode: (series: IptvSeriesDetails, episode: IptvEpisode) => void;
  onPageChange: (nextPage: number) => void;
  onRetryItems: () => void;
}

export function IptvWorkspace({
  status,
  statusLoading,
  savedHint,
  mediaType,
  categories,
  selectedCategory,
  itemsData,
  itemsLoading,
  itemsError,
  page,
  activePlayback,
  selectedSeries,
  loadingSeries,
  isAccountModalOpen,
  onCloseAccountModal,
  onConnect,
  onSaveCredentials,
  onForgetCredentials,
  onDisconnect,
  onSelectCategory,
  onSelectItem,
  onCloseSeries,
  onSelectEpisode,
  onPageChange,
  onRetryItems,
}: IptvWorkspaceProps) {
  const [serverInput, setServerInput] = useState(() => savedHint?.serverUrl || '');
  const [usernameInput, setUsernameInput] = useState(() => savedHint?.username || '');
  const [passwordInput, setPasswordInput] = useState('');
  const [submittingMode, setSubmittingMode] = useState<'connect' | 'save' | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [savingExisting, setSavingExisting] = useState(false);
  const [forgettingSaved, setForgettingSaved] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [activeSeasonNum, setActiveSeasonNum] = useState<number | null>(null);
  const [seriesPosterFailed, setSeriesPosterFailed] = useState(false);

  const loginFormRef = useRef<HTMLFormElement | null>(null);
  const modalFormRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (!status.connected && savedHint) {
      setServerInput((prev) => prev || savedHint.serverUrl);
      setUsernameInput((prev) => prev || savedHint.username);
    }
  }, [status.connected, savedHint]);

  const executeConnect = async (remember: boolean) => {
    setConnectError(null);
    setSubmittingMode(remember ? 'save' : 'connect');
    try {
      const errMsg = await onConnect(serverInput, usernameInput, passwordInput, remember);
      if (errMsg) {
        setConnectError(errMsg);
      } else {
        setPasswordInput('');
        onCloseAccountModal();
      }
    } finally {
      setSubmittingMode(null);
    }
  };

  const handleSubmitConnect = async (e: FormEvent) => {
    e.preventDefault();
    await executeConnect(false);
  };

  const handleSaveAndConnectClick = async (formEl: HTMLFormElement | null) => {
    if (formEl && !formEl.reportValidity()) return;
    await executeConnect(true);
  };

  const handleSaveExistingClick = async () => {
    setConnectError(null);
    setSavingExisting(true);
    try {
      const errMsg = await onSaveCredentials();
      if (errMsg) setConnectError(errMsg);
    } finally {
      setSavingExisting(false);
    }
  };

  const handleForgetClick = async () => {
    setConnectError(null);
    setForgettingSaved(true);
    try {
      await onForgetCredentials();
    } finally {
      setForgettingSaved(false);
    }
  };

  const handleDisconnectClick = async () => {
    setDisconnecting(true);
    try {
      await onDisconnect();
      onCloseAccountModal();
    } finally {
      setDisconnecting(false);
    }
  };

  // Loading initial connection status
  if (statusLoading) {
    return (
      <div className="bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.07] rounded-2xl py-16 px-6 text-center">
        <Loader2 className="w-8 h-8 text-indigo-600 dark:text-indigo-400 animate-spin mx-auto mb-3" />
        <p className="text-sm text-slate-600 dark:text-slate-300">جاري التحقق من اتصال خادم IPTV...</p>
      </div>
    );
  }

  // Disconnected Sign-In Studio Card
  if (!status.connected) {
    const busy = submittingMode !== null;
    return (
      <div className="bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] rounded-2xl p-6 sm:p-8 max-w-2xl mx-auto space-y-6 shadow-xs dark:shadow-none">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-400/30 flex items-center justify-center text-indigo-600 dark:text-indigo-300 shrink-0">
            <MonitorPlay className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
              ربط حساب Xtream Codes IPTV
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              أدخل بيانات اشتراكك لتحميل جميع التصنيفات والقنوات والأفلام والمسلسلات مباشرة من المصدر، مع إمكانية حفظ البيانات للدخول التلقائي لاحقاً.
            </p>
          </div>
        </div>

        {connectError && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-200">
            {connectError}
          </div>
        )}

        <form ref={loginFormRef} onSubmit={handleSubmitConnect} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="iptv-server-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              رابط الخادم (Server URL)
            </label>
            <div className="relative">
              <Server className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="iptv-server-url"
                type="url"
                dir="ltr"
                required
                value={serverInput}
                onChange={(e) => setServerInput(e.target.value)}
                placeholder="http://example.com:8080"
                className="w-full bg-slate-50 dark:bg-[#090C12] border border-slate-200 dark:border-white/[0.1] rounded-xl pr-10 pl-3 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-indigo-500 dark:focus:border-indigo-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="iptv-username" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                اسم المستخدم (Username)
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="iptv-username"
                  type="text"
                  dir="ltr"
                  required
                  autoComplete="username"
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  placeholder="username"
                  className="w-full bg-slate-50 dark:bg-[#090C12] border border-slate-200 dark:border-white/[0.1] rounded-xl pr-10 pl-3 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-indigo-500 dark:focus:border-indigo-400"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="iptv-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                كلمة المرور (Password)
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="iptv-password"
                  type="password"
                  dir="ltr"
                  required
                  autoComplete="current-password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-slate-50 dark:bg-[#090C12] border border-slate-200 dark:border-white/[0.1] rounded-xl pr-10 pl-3 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-indigo-500 dark:focus:border-indigo-400"
                />
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500">
              يتم حفظ البيانات بشكل مشفّر في جلسة محمية دون تخزين كلمة المرور في المتصفح.
            </p>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-white/[0.08] hover:bg-slate-200 dark:hover:bg-white/[0.14] border border-slate-200 dark:border-white/[0.1] disabled:opacity-60 text-slate-800 dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {submittingMode === 'connect' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                <span>{submittingMode === 'connect' ? 'جاري الاتصال...' : 'اتصال للجلسة فقط'}</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => handleSaveAndConnectClick(loginFormRef.current)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 dark:bg-indigo-500 hover:bg-indigo-500 dark:hover:bg-indigo-400 disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {submittingMode === 'save' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>{submittingMode === 'save' ? 'جاري الحفظ والاتصال...' : 'حفظ البيانات والاتصال'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    );
  }

  // Account Management Modal
  const modalBusy = submittingMode !== null;
  const accountModal = isAccountModalOpen && (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 dark:bg-black/75 backdrop-blur-xs">
      <div className="w-full max-w-lg bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.1] rounded-2xl p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <MonitorPlay className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">حساب Xtream IPTV المتصل</h3>
          </div>
          <button
            type="button"
            onClick={onCloseAccountModal}
            aria-label="إغلاق"
            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 dark:bg-[#090C12] border border-slate-200 dark:border-white/[0.06] rounded-xl p-4">
          <div>
            <p className="text-slate-500">اسم المستخدم</p>
            <p className="font-mono text-slate-900 dark:text-white font-medium mt-0.5">{status.username}</p>
          </div>
          <div>
            <p className="text-slate-500">الحالة</p>
            <p className="text-emerald-600 dark:text-emerald-400 font-medium mt-0.5">
              {status.status === 'Active' ? 'نشط' : status.status}
            </p>
          </div>
          <div className="col-span-2">
            <p className="text-slate-500">الخادم</p>
            <p dir="ltr" className="font-mono text-slate-700 dark:text-slate-300 truncate mt-0.5 text-right">
              {status.serverUrl}
            </p>
          </div>
          <div>
            <p className="text-slate-500">تاريخ الانتهاء</p>
            <p className="font-mono tabular-nums text-slate-800 dark:text-slate-200 mt-0.5">
              {status.expiresLabel || 'غير محدد'}
            </p>
          </div>
          <div>
            <p className="text-slate-500">الاتصالات المسموحة</p>
            <p className="font-mono tabular-nums text-slate-800 dark:text-slate-200 mt-0.5">
              {status.activeConnections ?? 0} / {status.maxConnections ?? 1}
            </p>
          </div>
        </div>

        {/* Dedicated Save / Saved Control Row Inside Modal */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 dark:bg-[#0B0E14] border border-slate-200 dark:border-white/[0.07] px-4 py-3">
          <div className="text-xs">
            <p className="font-semibold text-slate-900 dark:text-white">
              {status.saved ? 'بيانات الحساب محفوظة' : 'بيانات الحساب غير محفوظة'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {status.saved
                ? 'سيتم الاتصال تلقائياً بهذا الحساب عند فتح التطبيق لاحقاً.'
                : 'احفظ البيانات الآن لإعادة الاتصال تلقائياً دون كتابتها مجدداً.'}
            </p>
          </div>
          {status.saved ? (
            <button
              type="button"
              disabled={forgettingSaved}
              onClick={handleForgetClick}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 dark:hover:bg-rose-500/25 border border-rose-200 dark:border-rose-500/30 disabled:opacity-60 text-rose-700 dark:text-rose-200 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {forgettingSaved ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>حذف البيانات المحفوظة</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={savingExisting}
              onClick={handleSaveExistingClick}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 dark:bg-emerald-500 hover:bg-emerald-500 dark:hover:bg-emerald-400 disabled:opacity-60 text-white dark:text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {savingExisting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>حفظ البيانات</span>
            </button>
          )}
        </div>

        <form ref={modalFormRef} onSubmit={handleSubmitConnect} className="space-y-3 pt-2 border-t border-slate-200 dark:border-white/[0.07]">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">التبديل إلى حساب IPTV آخر:</p>
          {connectError && (
            <div className="rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
              {connectError}
            </div>
          )}
          <input
            type="url"
            dir="ltr"
            required
            value={serverInput}
            onChange={(e) => setServerInput(e.target.value)}
            placeholder="http://example.com:8080"
            className="w-full bg-slate-50 dark:bg-[#090C12] border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-indigo-500 dark:focus:border-indigo-400"
          />
          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="text"
              dir="ltr"
              required
              value={usernameInput}
              onChange={(e) => setUsernameInput(e.target.value)}
              placeholder="Username"
              className="w-full bg-slate-50 dark:bg-[#090C12] border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-indigo-500 dark:focus:border-indigo-400"
            />
            <input
              type="password"
              dir="ltr"
              required
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder="Password"
              className="w-full bg-slate-50 dark:bg-[#090C12] border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-indigo-500 dark:focus:border-indigo-400"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            {status.source === 'session' ? (
              <button
                type="button"
                disabled={disconnecting}
                onClick={handleDisconnectClick}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 dark:hover:bg-rose-500/25 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-200 text-xs font-medium cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>فصل الحساب</span>
              </button>
            ) : (
              <span className="text-[11px] text-slate-500">متصل من إعدادات البيئة</span>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={modalBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-100 dark:bg-white/[0.08] hover:bg-slate-200 dark:hover:bg-white/[0.14] border border-slate-200 dark:border-white/[0.1] disabled:opacity-60 text-slate-800 dark:text-slate-200 text-xs font-medium cursor-pointer"
              >
                {submittingMode === 'connect' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>تحديث الاتصال</span>
              </button>
              <button
                type="button"
                disabled={modalBusy}
                onClick={() => handleSaveAndConnectClick(modalFormRef.current)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 dark:bg-indigo-500 hover:bg-indigo-500 dark:hover:bg-indigo-400 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {submittingMode === 'save' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>حفظ وتحديث</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );

  const connectedStatusBar = (
    <div className="bg-white dark:bg-[#0B0E14] border border-slate-200 dark:border-white/[0.07] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300 min-w-0">
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 dark:text-white">
          <MonitorPlay className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span className="font-mono">{status.username}</span>
        </span>
        {status.expiresLabel && (
          <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            الانتهاء: {status.expiresLabel}
          </span>
        )}
        <span
          className={`inline-flex items-center gap-1 text-[11px] font-medium ${
            status.saved ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300/90'
          }`}
        >
          {status.saved ? (
            <>
              <BookmarkCheck className="w-3.5 h-3.5" />
              <span>البيانات محفوظة للدخول التلقائي</span>
            </>
          ) : (
            <span>جلسة مؤقتة — اضغط حفظ البيانات للاحتفاظ بالحساب</span>
          )}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {!status.saved ? (
          <button
            type="button"
            disabled={savingExisting}
            onClick={handleSaveExistingClick}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 dark:bg-emerald-500 hover:bg-emerald-500 dark:hover:bg-emerald-400 disabled:opacity-60 text-white dark:text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {savingExisting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>{savingExisting ? 'جاري الحفظ...' : 'حفظ البيانات'}</span>
          </button>
        ) : (
          <>
            <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold whitespace-nowrap shrink-0">
              <Check className="w-3.5 h-3.5" />
              <span>تم حفظ البيانات</span>
            </span>
            <button
              type="button"
              disabled={forgettingSaved}
              onClick={handleForgetClick}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 dark:bg-white/[0.05] hover:bg-rose-50 dark:hover:bg-rose-500/15 border border-slate-200 dark:border-white/[0.08] hover:border-rose-300 dark:hover:border-rose-500/30 text-slate-700 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-200 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {forgettingSaved ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>حذف المحفوظ</span>
            </button>
          </>
        )}
      </div>
    </div>
  );

  // Series Detail & Episodes Drawer View
  if (mediaType === 'series' && (loadingSeries || selectedSeries)) {
    const seasons = selectedSeries?.seasons || [];
    const currentSeason =
      seasons.find((s) => s.seasonNumber === activeSeasonNum) || seasons[0] || null;

    return (
      <>
        {accountModal}
        <div className="space-y-5">
          {connectedStatusBar}
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                setActiveSeasonNum(null);
                setSeriesPosterFailed(false);
                onCloseSeries();
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] hover:border-indigo-400/50 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
              <span>العودة إلى قائمة المسلسلات</span>
            </button>
          </div>

          {loadingSeries ? (
            <div className="bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.07] rounded-2xl py-16 text-center">
              <Loader2 className="w-8 h-8 text-indigo-600 dark:text-indigo-400 animate-spin mx-auto mb-3" />
              <p className="text-sm text-slate-600 dark:text-slate-300">جاري جلب المواسم والحلقات...</p>
            </div>
          ) : selectedSeries ? (
            <div className="space-y-5">
              {/* Series Overview Header */}
              <div className="bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] rounded-2xl p-5 flex flex-col sm:flex-row gap-5">
                <div className="w-32 sm:w-40 aspect-[2/3] rounded-xl overflow-hidden bg-slate-900 dark:bg-[#080B10] border border-slate-200 dark:border-white/[0.07] shrink-0 flex items-center justify-center">
                  {selectedSeries.poster && !seriesPosterFailed ? (
                    <img
                      src={selectedSeries.poster}
                      alt={selectedSeries.title}
                      referrerPolicy="no-referrer"
                      onError={() => setSeriesPosterFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Clapperboard className="w-9 h-9 text-indigo-400/60" />
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-2.5">
                  <h3 dir="auto" className="font-display text-xl font-bold text-slate-900 dark:text-white">
                    {selectedSeries.title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    {selectedSeries.year && (
                      <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {selectedSeries.year}
                      </span>
                    )}
                    {selectedSeries.rating && (
                      <>
                        {selectedSeries.year && <span aria-hidden="true">·</span>}
                        <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                          <Star className="w-3.5 h-3.5 fill-amber-500 dark:fill-amber-400" />
                          <span>{selectedSeries.rating}</span>
                        </span>
                      </>
                    )}
                    {selectedSeries.genre && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-indigo-600 dark:text-indigo-300">{selectedSeries.genre}</span>
                      </>
                    )}
                  </div>
                  {selectedSeries.plot && (
                    <p dir="auto" className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
                      {selectedSeries.plot}
                    </p>
                  )}
                  {selectedSeries.cast && (
                    <p dir="auto" className="text-xs text-slate-500">
                      طاقم العمل: {selectedSeries.cast}
                    </p>
                  )}
                </div>
              </div>

              {/* Season Tabs */}
              {seasons.length > 0 ? (
                <div className="space-y-4">
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    {seasons.map((season) => {
                      const active = currentSeason?.seasonNumber === season.seasonNumber;
                      return (
                        <button
                          key={season.seasonNumber}
                          type="button"
                          onClick={() => setActiveSeasonNum(season.seasonNumber)}
                          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            active
                              ? 'bg-indigo-600 dark:bg-indigo-500 text-white font-semibold'
                              : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:border-indigo-400/50'
                          }`}
                        >
                          <Layers className="w-3.5 h-3.5" />
                          <span>{season.label}</span>
                          <span className="font-mono tabular-nums text-[11px] opacity-80">
                            {season.episodes.length}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Episodes Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {currentSeason?.episodes.map((ep) => {
                      const playing = activePlayback?.id === ep.id && activePlayback.mediaType === 'series';
                      return (
                        <button
                          key={ep.id}
                          type="button"
                          onClick={() => onSelectEpisode(selectedSeries, ep)}
                          className={`flex items-center justify-between gap-3 p-3.5 rounded-xl border text-right transition-colors cursor-pointer ${
                            playing
                              ? 'bg-indigo-50 dark:bg-indigo-500/18 border-indigo-500 dark:border-indigo-400/70'
                              : 'bg-white dark:bg-[#0F141D] border-slate-200 dark:border-white/[0.07] hover:border-indigo-400 dark:hover:border-indigo-400/45 hover:bg-slate-50 dark:hover:bg-[#141B27]'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-mono tabular-nums text-indigo-600 dark:text-indigo-300">
                              الحلقة {ep.episodeNum}
                              {ep.duration ? ` · ${ep.duration}` : ''}
                            </p>
                            <p dir="auto" className="text-sm font-medium text-slate-900 dark:text-white truncate mt-0.5">
                              {ep.title}
                            </p>
                          </div>
                          <span className="p-2 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 shrink-0">
                            <Play className="w-4 h-4" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] rounded-xl py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  لا توجد حلقات منشورة لهذا المسلسل على المصدر حالياً.
                </div>
              )}
            </div>
          ) : null}
        </div>
      </>
    );
  }

  return (
    <>
      {accountModal}
      <div className="space-y-4">
        {connectedStatusBar}
        {/* Source Exact Categories Horizontal Strip */}
        {categories.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5">
            <button
              type="button"
              onClick={() => onSelectCategory('all')}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedCategory === 'all'
                  ? 'bg-indigo-600 dark:bg-indigo-500 text-white font-semibold'
                  : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:border-indigo-400/50'
              }`}
            >
              جميع تصنيفات المصدر
            </button>
            {categories.map((cat) => {
              const active = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onSelectCategory(cat.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-indigo-600 dark:bg-indigo-500 text-white font-semibold'
                      : 'bg-white dark:bg-[#0F141D] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:border-indigo-400/50'
                  }`}
                >
                  <span dir="auto">{cat.name}</span>
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      active ? 'text-indigo-100' : 'text-slate-500'
                    }`}
                  >
                    {cat.itemCount.toLocaleString('en-US')}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Error State */}
        {itemsError && (
          <div className="bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-rose-800 dark:text-rose-200">
                تعذر جلب محتوى IPTV
              </h3>
              <p className="text-xs text-rose-700 dark:text-rose-300/80 mt-1">{itemsError}</p>
            </div>
            <button
              type="button"
              onClick={onRetryItems}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 dark:bg-rose-500 hover:bg-rose-500 dark:hover:bg-rose-400 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>إعادة المحاولة</span>
            </button>
          </div>
        )}

        {/* Loading Grid */}
        {itemsLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {Array.from({ length: 12 }).map((_, idx) => (
              <div
                key={idx}
                className="h-[220px] rounded-xl bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.06] animate-pulse overflow-hidden"
              >
                <div className="h-28 bg-slate-100 dark:bg-white/[0.04]" />
                <div className="p-3.5 space-y-2">
                  <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-white/[0.06]" />
                  <div className="h-3 w-1/2 rounded bg-slate-100 dark:bg-white/[0.04]" />
                </div>
              </div>
            ))}
          </div>
        ) : itemsData.items.length === 0 ? (
          <div className="bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] rounded-xl py-16 px-6 text-center">
            <div className="w-12 h-12 rounded-full bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-400/30 flex items-center justify-center mx-auto mb-3 text-indigo-600 dark:text-indigo-300">
              <MonitorPlay className="w-5 h-5" />
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              لا توجد عناصر مطابقة في هذا التصنيف
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
              جرب اختيار تصنيف آخر أو تعديل كلمات البحث.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5">
              {itemsData.items.map((item) => (
                <IptvCard
                  key={`${item.mediaType}:${item.id}`}
                  item={item}
                  isActive={
                    activePlayback?.id === item.id && activePlayback?.mediaType === item.mediaType
                  }
                  onSelect={onSelectItem}
                />
              ))}
            </div>

            {itemsData.totalPages > 1 && (
              <div className="flex items-center justify-between gap-4 pt-4 border-t border-slate-200 dark:border-white/[0.08]">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => {
                    onPageChange(Math.max(1, page - 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white dark:bg-[#0F141D] border border-slate-200 dark:border-white/[0.08] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-slate-300 dark:hover:border-white/[0.2] cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                  <span>الصفحة السابقة</span>
                </button>

                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  صفحة {itemsData.page} من {itemsData.totalPages.toLocaleString('en-US')}
                </span>

                <button
                  type="button"
                  disabled={page >= itemsData.totalPages}
                  onClick={() => {
                    onPageChange(Math.min(itemsData.totalPages, page + 1));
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
      </div>
    </>
  );
}
