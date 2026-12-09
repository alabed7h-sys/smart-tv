import { Heart, Play } from 'lucide-react';
import { getCategoryNameAr } from '../data/translations';
import type { TvChannel } from '../types/tv';
import { ChannelLogo } from './ChannelLogo';

interface ChannelCardProps {
  channel: TvChannel;
  isActive: boolean;
  isFavorite: boolean;
  viewMode: 'grid' | 'list';
  onSelect: (channel: TvChannel) => void;
  onToggleFavorite: (channelId: string) => void;
}

export function ChannelCard({
  channel,
  isActive,
  isFavorite,
  viewMode,
  onSelect,
  onToggleFavorite,
}: ChannelCardProps) {
  const topQuality = channel.streams[0]?.quality;
  const visibleCats = channel.categories.filter((c) => c !== 'geo_restricted');
  const categoryText = (visibleCats.length > 0 ? visibleCats : channel.categories)
    .slice(0, 2)
    .map((c) => getCategoryNameAr(c))
    .join(' · ');

  const rating = channel.contentRating || 'general';
  const isMoviesClips = rating === 'movies_clips';
  const isGeoRestricted = Boolean(channel.isGeoRestricted);

  const cardSurfaceClass = isActive
    ? isGeoRestricted
      ? 'bg-violet-500/15 border-violet-400/65'
      : isMoviesClips
        ? 'bg-sky-500/15 border-sky-400/65'
        : 'bg-amber-500/10 border-amber-500/45'
    : isGeoRestricted
      ? 'bg-[#141122] border-violet-500/35 hover:border-violet-400/65 hover:bg-[#19152B]'
      : isMoviesClips
        ? 'bg-[#0E1821] border-sky-500/35 hover:border-sky-400/65 hover:bg-[#12202C]'
        : 'bg-[#0F141D] border-white/[0.07] hover:border-white/[0.18] hover:bg-[#141A25]';

  const titleHoverClass = isGeoRestricted
    ? 'group-hover:text-violet-300'
    : isMoviesClips
      ? 'group-hover:text-sky-300'
      : 'group-hover:text-amber-300';

  const geoLabel = channel.hasOpenStream ? 'مشفرة إقليمياً · مصدر مفتوح' : 'مشفرة إقليمياً';

  if (viewMode === 'list') {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect(channel)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(channel);
          }
        }}
        className={`group flex items-center justify-between gap-4 px-3.5 py-2.5 rounded-lg border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${cardSurfaceClass}`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <ChannelLogo src={channel.logo} name={channel.name} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-medium text-white truncate">
                {channel.name}
              </h3>
              {isGeoRestricted && (
                <span className="text-[11px] font-medium text-violet-300 shrink-0">
                  {geoLabel}
                </span>
              )}
              {isMoviesClips && (
                <span className="text-[11px] font-medium text-sky-400 shrink-0">
                  أفلام ومقاطع
                </span>
              )}
              {isActive && (
                <span className="text-[11px] font-medium text-amber-400 shrink-0">
                  قيد التشغيل
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-400 truncate mt-0.5">
              <span>{channel.countryFlag}</span>
              <span>{channel.countryNameAr}</span>
              <span aria-hidden="true">·</span>
              <span>{categoryText}</span>
              {topQuality && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-300">
                    {topQuality}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite(channel.id);
            }}
            aria-label={isFavorite ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}
            className="p-2 rounded-md text-slate-400 hover:text-amber-400 hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <Heart className={`w-4 h-4 ${isFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
          </button>
          <span className="p-2 rounded-md text-slate-400 group-hover:text-amber-400 transition-colors">
            <Play className="w-4 h-4" />
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(channel)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(channel);
        }
      }}
      className={`group flex flex-col justify-between gap-3 p-3.5 rounded-xl border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${cardSurfaceClass}`}
    >
      <div className="flex items-start justify-between gap-3">
        <ChannelLogo src={channel.logo} name={channel.name} size="md" />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(channel.id);
          }}
          aria-label={isFavorite ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}
          className="p-1.5 rounded-md text-slate-500 hover:text-amber-400 hover:bg-white/[0.06] transition-colors cursor-pointer"
        >
          <Heart className={`w-4 h-4 ${isFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
        </button>
      </div>

      <div className="min-w-0 space-y-1">
        <h3 className={`font-display text-sm font-semibold text-white truncate transition-colors ${titleHoverClass}`}>
          {channel.name}
        </h3>
        <div className="flex items-center gap-1.5 text-xs text-slate-400 truncate">
          <span aria-hidden="true">{channel.countryFlag}</span>
          <span className="truncate">{channel.countryNameAr}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate">{categoryText}</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[11px] text-slate-400">
        <div className="flex items-center gap-1.5 min-w-0 truncate">
          {isGeoRestricted ? (
            <span className="font-medium text-violet-300 truncate">{geoLabel}</span>
          ) : isMoviesClips ? (
            <span className="font-medium text-sky-400">أفلام ومقاطع</span>
          ) : (
            <span className="font-mono tabular-nums">
              {topQuality || 'بث مباشر'}
            </span>
          )}
          {isGeoRestricted && isMoviesClips && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-sky-400 shrink-0">أفلام</span>
            </>
          )}
          {topQuality && (isGeoRestricted || isMoviesClips) && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums shrink-0">{topQuality}</span>
            </>
          )}
        </div>
        <span
          className={`inline-flex items-center gap-1 font-medium shrink-0 ${
            isActive
              ? 'text-amber-400'
              : isGeoRestricted
                ? 'text-violet-300 group-hover:text-violet-200'
                : isMoviesClips
                  ? 'text-sky-300 group-hover:text-sky-200'
                  : 'text-slate-300 group-hover:text-amber-300'
          }`}
        >
          <Play className="w-3 h-3" />
          <span>{isActive ? 'يعمل الآن' : 'مشاهدة'}</span>
        </span>
      </div>
    </div>
  );
}
