import { useState } from 'react';
import { Film, Play } from 'lucide-react';
import type { FreeMovie } from '../types/tv';

interface MovieCardProps {
  movie: FreeMovie;
  isActive: boolean;
  isLoadingStream: boolean;
  onSelect: (movie: FreeMovie) => void;
}

export function MovieCard({ movie, isActive, isLoadingStream, onSelect }: MovieCardProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(movie)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(movie);
        }
      }}
      className={`group flex flex-col overflow-hidden rounded-xl border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
        isActive
          ? 'bg-sky-50 dark:bg-sky-500/12 border-sky-500 dark:border-sky-400/70'
          : 'bg-white dark:bg-[#0E1821] border-sky-200 dark:border-sky-500/25 hover:border-sky-400 dark:hover:border-sky-400/60 hover:bg-sky-50/50 dark:hover:bg-[#13202B]'
      }`}
    >
      {/* Poster 16:9 YouTube */}
      <div className="relative aspect-video w-full bg-slate-900 dark:bg-[#090D13] overflow-hidden border-b border-slate-200 dark:border-white/[0.06]">
        {!imgFailed ? (
          <img
            src={movie.poster}
            alt={movie.title}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="h-full w-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-slate-800 to-slate-950 dark:from-[#111926] dark:to-[#0A0E14]">
            <Film className="w-8 h-8 text-sky-400/70 mb-2" />
            <span className="text-xs font-medium text-slate-300 dark:text-slate-400 line-clamp-2">
              {movie.title}
            </span>
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-85" />
        <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between text-[11px] text-slate-200">
          <span className="font-medium text-sky-300">{movie.genre}</span>
          {(movie.durationText || movie.year) && (
            <span className="font-mono tabular-nums text-slate-100">
              {movie.durationText || movie.year}
            </span>
          )}
        </div>
      </div>

      {/* Movie Details */}
      <div className="flex-1 p-3.5 flex flex-col justify-between gap-2.5">
        <div className="space-y-1">
          <h3
            dir="auto"
            className="font-display text-sm font-semibold text-slate-900 dark:text-white line-clamp-2 leading-snug group-hover:text-sky-700 dark:group-hover:text-sky-300 transition-colors"
          >
            {movie.title}
          </h3>
          {movie.channelName ? (
            <p dir="auto" className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {movie.channelName}
              {movie.publishedLabelAr ? ` · ${movie.publishedLabelAr}` : movie.year ? ` · ${movie.year}` : ''}
            </p>
          ) : movie.description ? (
            <p dir="auto" className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
              {movie.description}
            </p>
          ) : (
            <p className="text-xs text-slate-500">
              {movie.publishedLabelAr || 'فيلم كامل متاح على يوتيوب'}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-white/[0.06] text-[11px] text-slate-500 dark:text-slate-400">
          <span className="font-mono tabular-nums">
            {movie.downloads > 0 ? `${movie.downloads.toLocaleString('en-US')} مشاهدة` : 'يوتيوب'}
          </span>
          <span className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-300 group-hover:text-sky-800 dark:group-hover:text-sky-200">
            <Play className="w-3 h-3" />
            <span>{isLoadingStream ? 'جاري التجهيز...' : isActive ? 'يعمل الآن' : 'شاهد الفيلم'}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
