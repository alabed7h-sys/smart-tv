import { useMemo, useState } from 'react';
import {
  BookmarkCheck,
  Clapperboard,
  Film,
  MonitorPlay,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Tv,
  X,
} from 'lucide-react';
import type { IptvAccountStatus, IptvCategory, IptvMediaType } from '../types/tv';

interface IptvSidebarProps {
  status: IptvAccountStatus;
  mediaType: IptvMediaType;
  categories: IptvCategory[];
  totalItems: number;
  selectedCategory: string;
  loadingCategories: boolean;
  onChangeMediaType: (type: IptvMediaType) => void;
  onSelectCategory: (categoryId: string) => void;
  onRefreshCategories: () => void;
  onOpenAccountModal: () => void;
  onSaveCredentials: () => Promise<string | null>;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export function IptvSidebar({
  status,
  mediaType,
  categories,
  totalItems,
  selectedCategory,
  loadingCategories,
  onChangeMediaType,
  onSelectCategory,
  onRefreshCategories,
  onOpenAccountModal,
  onSaveCredentials,
  isOpenMobile,
  onCloseMobile,
}: IptvSidebarProps) {
  const [catQuery, setCatQuery] = useState('');
  const [saving, setSaving] = useState(false);

  const filteredCategories = useMemo(() => {
    const q = catQuery.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter((c) => c.name.toLowerCase().includes(q));
  }, [categories, catQuery]);

  const handlePickCategory = (id: string) => {
    onSelectCategory(id);
    onCloseMobile();
  };

  const handleQuickSave = async () => {
    setSaving(true);
    try {
      await onSaveCredentials();
    } finally {
      setSaving(false);
    }
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-[#0B0E14] border-l border-slate-200 dark:border-white/[0.07] transition-colors">
      {/* Header */}
      <div className="p-4 border-b border-slate-200 dark:border-white/[0.07] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MonitorPlay className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
            تصنيفات IPTV
          </h2>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {status.connected && (
            <button
              type="button"
              onClick={onRefreshCategories}
              disabled={loadingCategories}
              title="تحديث التصنيفات من المصدر"
              aria-label="تحديث التصنيفات من المصدر"
              className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingCategories ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="إغلاق القائمة"
            className="lg:hidden p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Media Type Switcher (Live / VOD / Series) */}
      <div className="p-2.5 border-b border-slate-200 dark:border-white/[0.06]">
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#07090D] border border-slate-200 dark:border-white/[0.06]">
          <button
            type="button"
            onClick={() => onChangeMediaType('live')}
            className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
              mediaType === 'live'
                ? 'bg-indigo-600 dark:bg-indigo-500 text-white font-semibold shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white dark:hover:bg-white/[0.04]'
            }`}
          >
            <Tv className="w-3.5 h-3.5" />
            <span>قنوات</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeMediaType('vod')}
            className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
              mediaType === 'vod'
                ? 'bg-indigo-600 dark:bg-indigo-500 text-white font-semibold shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white dark:hover:bg-white/[0.04]'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            <span>أفلام</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeMediaType('series')}
            className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
              mediaType === 'series'
                ? 'bg-indigo-600 dark:bg-indigo-500 text-white font-semibold shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white dark:hover:bg-white/[0.04]'
            }`}
          >
            <Clapperboard className="w-3.5 h-3.5" />
            <span>مسلسلات</span>
          </button>
        </div>
      </div>

      {/* Category Filter Input */}
      {status.connected && (
        <div className="p-3 border-b border-slate-200 dark:border-white/[0.06]">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={catQuery}
              onChange={(e) => setCatQuery(e.target.value)}
              placeholder="ابحث في تصنيفات المصدر..."
              className="w-full bg-slate-100 dark:bg-[#131822] border border-slate-200 dark:border-white/[0.08] rounded-lg pr-8 pl-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 dark:focus:border-indigo-400/60"
            />
          </div>
        </div>
      )}

      {/* Exact Source Categories List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {!status.connected ? (
          <div className="px-3 py-8 text-center space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              قم بتسجيل الدخول بحساب Xtream IPTV لعرض جميع التصنيفات الواردة من المصدر هنا.
            </p>
          </div>
        ) : loadingCategories && categories.length === 0 ? (
          <div className="space-y-1.5 p-1">
            {Array.from({ length: 10 }).map((_, idx) => (
              <div
                key={idx}
                className="h-9 rounded-lg bg-slate-100 dark:bg-white/[0.04] animate-pulse"
              />
            ))}
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => handlePickCategory('all')}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                selectedCategory === 'all'
                  ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 font-semibold border border-indigo-400/40'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-white border border-transparent'
              }`}
            >
              <span className="truncate">جميع التصنيفات</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                {totalItems.toLocaleString('en-US')}
              </span>
            </button>

            {filteredCategories.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">
                لا يوجد تصنيف مطابق للبحث
              </p>
            ) : (
              filteredCategories.map((cat) => {
                const active = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handlePickCategory(cat.id)}
                    title={cat.name}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 font-semibold border border-indigo-400/40'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-white border border-transparent'
                    }`}
                  >
                    <span dir="auto" className="truncate text-right">
                      {cat.name}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                      {cat.itemCount.toLocaleString('en-US')}
                    </span>
                  </button>
                );
              })
            )}
          </>
        )}
      </div>

      {/* Subscription Summary Footer */}
      {status.connected && (
        <div className="p-3.5 border-t border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#080A0F] space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-500 dark:text-slate-400 truncate">
              الحساب: <span className="font-mono text-slate-800 dark:text-slate-200">{status.username}</span>
            </span>
            <span className="text-emerald-600 dark:text-emerald-400 font-medium shrink-0">
              {status.status === 'Active' ? 'نشط' : status.status || 'متصل'}
            </span>
          </div>
          {status.expiresLabel && (
            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
              ينتهي في: {status.expiresLabel}
              {status.saved ? ' · بيانات محفوظة' : ''}
            </p>
          )}
          {!status.saved ? (
            <button
              type="button"
              disabled={saving}
              onClick={handleQuickSave}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 dark:bg-emerald-500 hover:bg-emerald-500 dark:hover:bg-emerald-400 disabled:opacity-60 text-white dark:text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'جاري الحفظ...' : 'حفظ البيانات'}</span>
            </button>
          ) : (
            <div className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium">
              <BookmarkCheck className="w-3.5 h-3.5" />
              <span>تم حفظ البيانات</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              onOpenAccountModal();
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.1] border border-slate-200 dark:border-white/[0.08] text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-300" />
            <span>إدارة حساب IPTV</span>
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[272px] shrink-0 h-[calc(100vh-64px)] sticky top-[64px]">
        {sidebarContent}
      </aside>

      {isOpenMobile && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[296px] max-w-[85vw] h-full shadow-2xl">{sidebarContent}</div>
          <button
            type="button"
            aria-label="إغلاق القائمة"
            onClick={onCloseMobile}
            className="flex-1 bg-black/50 dark:bg-black/65 backdrop-blur-xs"
          />
        </div>
      )}
    </>
  );
}
