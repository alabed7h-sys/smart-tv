import { Trophy, X } from 'lucide-react';
import type { MatchLeagueMeta } from '../types/tv';

interface LeagueSidebarProps {
  leagues: MatchLeagueMeta[];
  selectedLeague: string;
  totalMatches: number;
  onSelectLeague: (leagueId: string) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export function LeagueSidebar({
  leagues,
  selectedLeague,
  totalMatches,
  onSelectLeague,
  isOpenMobile,
  onCloseMobile,
}: LeagueSidebarProps) {
  const handlePick = (leagueId: string) => {
    onSelectLeague(leagueId);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-[#0B0E14] border-l border-slate-200 dark:border-white/[0.07] transition-colors">
      <div className="p-4 border-b border-slate-200 dark:border-white/[0.07] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Trophy className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
            البطولات والدوريات
          </h2>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="إغلاق القائمة"
          className="lg:hidden p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 py-3 border-b border-slate-200 dark:border-white/[0.06] text-xs text-slate-500 dark:text-slate-400">
        <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-300 font-semibold">
          {totalMatches.toLocaleString('en-US')}
        </span>{' '}
        مباراة ضمن البطولات المختارة
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        <button
          type="button"
          onClick={() => handlePick('all')}
          className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs transition-colors cursor-pointer ${
            selectedLeague === 'all'
              ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 font-semibold border border-emerald-500/40'
              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-white border border-transparent'
          }`}
        >
          <span className="truncate">جميع البطولات</span>
          <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
            {totalMatches}
          </span>
        </button>

        {leagues.map((league) => {
          const active = selectedLeague === league.id;
          return (
            <button
              key={league.id}
              type="button"
              onClick={() => handlePick(league.id)}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs transition-colors cursor-pointer ${
                active
                  ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 font-semibold border border-emerald-500/40'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-white border border-transparent'
              }`}
            >
              <div className="min-w-0 text-right">
                <p className="truncate">{league.nameAr}</p>
                <p className="text-[11px] text-slate-500 truncate">{league.countryAr}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {league.liveCount > 0 && (
                  <span
                    title={`${league.liveCount} مباراة مباشرة`}
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-rose-600 dark:text-rose-400"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
                    <span className="font-mono tabular-nums">{league.liveCount}</span>
                  </span>
                )}
                <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                  {league.matchCount}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[272px] shrink-0 h-[calc(100vh-64px)] sticky top-[64px]">
        {sidebarContent}
      </aside>

      {isOpenMobile && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[290px] max-w-[85vw] h-full shadow-2xl">{sidebarContent}</div>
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
