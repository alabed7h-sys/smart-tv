import { Film, X } from 'lucide-react';

export interface MovieGenreItem {
  id: string;
  label: string;
}

export const MOVIE_GENRES: MovieGenreItem[] = [
  { id: 'all', label: 'جميع أفلام يوتيوب' },
  { id: 'arabic', label: 'أفلام عربية' },
  { id: 'american', label: 'أفلام أمريكية' },
  { id: 'french', label: 'أفلام فرنسية' },
  { id: 'italian', label: 'أفلام إيطالية' },
];

interface MovieGenreSidebarProps {
  selectedGenre: string;
  totalMovies: number;
  onSelectGenre: (genreId: string) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export function MovieGenreSidebar({
  selectedGenre,
  totalMovies,
  onSelectGenre,
  isOpenMobile,
  onCloseMobile,
}: MovieGenreSidebarProps) {
  const handlePick = (genreId: string) => {
    onSelectGenre(genreId);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-[#0B0E14] border-l border-slate-200 dark:border-white/[0.07] transition-colors">
      <div className="p-4 border-b border-slate-200 dark:border-white/[0.07] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Film className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
            أقسام أفلام يوتيوب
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
        <span className="font-mono tabular-nums text-sky-700 dark:text-sky-300 font-semibold">
          {totalMovies.toLocaleString('en-US')}
        </span>{' '}
        فيلم يوتيوب متاح للمشاهدة
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {MOVIE_GENRES.map((genre) => {
          const active = selectedGenre === genre.id;
          return (
            <button
              key={genre.id}
              type="button"
              onClick={() => handlePick(genre.id)}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs transition-colors cursor-pointer ${
                active
                  ? 'bg-sky-500/15 text-sky-800 dark:text-sky-300 font-semibold border border-sky-500/40'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-white border border-transparent'
              }`}
            >
              <span className="truncate">{genre.label}</span>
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
