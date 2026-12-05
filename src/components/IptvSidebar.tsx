import { useMemo, useState } from 'react';
import { Plus, RefreshCw, Search, Trash2, Tv, X } from 'lucide-react';
import type { IptvAccount } from '../types/tv';

interface IptvSidebarProps {
  accounts: IptvAccount[];
  activeAccount: IptvAccount | null;
  selectedGroup: string;
  onSelectAccount: (accountId: string) => void;
  onSelectGroup: (groupId: string) => void;
  onAddAccount: () => void;
  onRefreshAccount: (account: IptvAccount) => void;
  onDeleteAccount: (accountId: string) => void;
  refreshingAccountId: string | null;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export function IptvSidebar({
  accounts,
  activeAccount,
  selectedGroup,
  onSelectAccount,
  onSelectGroup,
  onAddAccount,
  onRefreshAccount,
  onDeleteAccount,
  refreshingAccountId,
  isOpenMobile,
  onCloseMobile,
}: IptvSidebarProps) {
  const [groupQuery, setGroupQuery] = useState('');

  const filteredGroups = useMemo(() => {
    if (!activeAccount) return [];
    const q = groupQuery.trim().toLowerCase();
    if (!q) return activeAccount.groups;
    return activeAccount.groups.filter((g) => g.name.toLowerCase().includes(q));
  }, [activeAccount, groupQuery]);

  const handlePickGroup = (groupId: string) => {
    onSelectGroup(groupId);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0E1117] border-l border-white/[0.08]">
      <div className="p-4 border-b border-white/[0.08] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Tv className="w-4 h-4 text-amber-400 shrink-0" />
          <h2 className="font-display text-sm font-semibold text-white truncate">
            اشتراكات IPTV
          </h2>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="إغلاق القائمة"
          className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Saved Accounts Switcher */}
      <div className="p-3 border-b border-white/[0.08] space-y-2">
        <button
          type="button"
          onClick={() => {
            onCloseMobile();
            onAddAccount();
          }}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>إضافة اشتراك IPTV</span>
        </button>

        {accounts.length > 0 && (
          <div className="space-y-1 pt-1">
            {accounts.map((acc) => {
              const isSelected = activeAccount?.id === acc.id;
              const isRefreshing = refreshingAccountId === acc.id;
              return (
                <div
                  key={acc.id}
                  className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg border text-xs transition-colors ${
                    isSelected
                      ? 'bg-amber-500/12 border-amber-500/35 text-amber-200'
                      : 'bg-[#131822] border-white/[0.06] text-slate-300 hover:border-white/[0.15]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectAccount(acc.id)}
                    className="flex-1 text-right min-w-0 cursor-pointer"
                  >
                    <p className="font-medium truncate">{acc.name}</p>
                    <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                      {acc.channels.length.toLocaleString('en-US')} قناة
                    </p>
                  </button>
                  <div className="flex items-center gap-0.5 shrink-0">
                    {acc.m3uUrl && (
                      <button
                        type="button"
                        disabled={isRefreshing}
                        onClick={() => onRefreshAccount(acc)}
                        title="تحديث القائمة"
                        aria-label="تحديث القائمة"
                        className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.08] cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteAccount(acc.id)}
                      title="حذف الاشتراك"
                      aria-label="حذف الاشتراك"
                      className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-white/[0.08] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Group Search & Bouquets */}
      {activeAccount && (
        <>
          <div className="p-3 border-b border-white/[0.06]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={groupQuery}
                onChange={(e) => setGroupQuery(e.target.value)}
                placeholder="ابحث عن باقة..."
                className="w-full bg-[#151A24] border border-white/[0.08] rounded-lg pr-8 pl-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500/60"
              />
            </div>
          </div>

          <div className="p-2 border-b border-white/[0.06]">
            <button
              type="button"
              onClick={() => handlePickGroup('all')}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                selectedGroup === 'all'
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  : 'text-slate-300 hover:bg-white/[0.05] border border-transparent'
              }`}
            >
              <span className="truncate">جميع الباقات</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                {activeAccount.channels.length.toLocaleString('en-US')}
              </span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
            {filteredGroups.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-8">
                لا توجد باقات مطابقة
              </p>
            ) : (
              filteredGroups.map((group) => {
                const active = selectedGroup === group.id;
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => handlePickGroup(group.id)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500/15 text-amber-300 font-semibold border border-amber-500/30'
                        : 'text-slate-300 hover:bg-white/[0.04] hover:text-white border border-transparent'
                    }`}
                  >
                    <span className="truncate text-right">{group.name}</span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                      {group.channelCount.toLocaleString('en-US')}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[272px] shrink-0 h-[calc(100vh-61px)] sticky top-[61px]">
        {sidebarContent}
      </aside>

      {isOpenMobile && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[290px] max-w-[85vw] h-full shadow-2xl">{sidebarContent}</div>
          <button
            type="button"
            aria-label="إغلاق القائمة"
            onClick={onCloseMobile}
            className="flex-1 bg-black/65 backdrop-blur-xs"
          />
        </div>
      )}
    </>
  );
}
