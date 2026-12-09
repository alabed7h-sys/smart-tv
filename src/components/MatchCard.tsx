import { useState } from 'react';
import { ExternalLink, Loader2, Play, Shield, Tv } from 'lucide-react';
import type { FootballMatch } from '../types/tv';

interface TeamBadgeProps {
  name: string;
  logo: string | null;
}

function TeamBadge({ name, logo }: TeamBadgeProps) {
  const [failed, setFailed] = useState(false);

  if (!logo || failed) {
    return (
      <div className="h-9 w-9 rounded-lg bg-slate-100 dark:bg-[#090D13] border border-slate-200 dark:border-white/[0.08] flex items-center justify-center shrink-0 text-slate-500 dark:text-slate-400">
        <Shield className="w-4 h-4" />
      </div>
    );
  }

  return (
    <div className="h-9 w-9 rounded-lg bg-slate-100 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.08] p-1 flex items-center justify-center shrink-0 overflow-hidden">
      <img
        src={logo}
        alt={name}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
        className="h-full w-full object-contain"
      />
    </div>
  );
}

interface MatchCardProps {
  match: FootballMatch;
  showDateLabel?: boolean;
  onPlayChannel?: (channelId: string) => void;
  loadingChannelId?: string | null;
}

export function MatchCard({
  match,
  showDateLabel = false,
  onPlayChannel,
  loadingChannelId = null,
}: MatchCardProps) {
  const isLive = match.status === 'live';
  const isFinished = match.status === 'finished';
  const isPostponed = match.status === 'postponed';

  const hasScore = match.home.score !== null && match.away.score !== null;
  const matchedChannel = match.matchedChannel ?? null;
  const freeChannels = match.freeChannels ?? [];

  const containerClass = isLive
    ? 'bg-emerald-50/70 dark:bg-[#0D1A16] border-emerald-400 dark:border-emerald-500/40'
    : 'bg-white dark:bg-[#11151C] border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.18]';

  return (
    <article
      className={`rounded-xl border transition-colors p-4 flex flex-col gap-3 ${containerClass}`}
    >
      {/* Top Unboxed Metadata Row */}
      <div className="flex items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-white/[0.06] pb-2.5">
        <div className="flex items-center gap-1.5 min-w-0 truncate">
          <span className="font-medium text-slate-700 dark:text-slate-300 truncate">{match.leagueNameAr}</span>
          {match.round && (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate">{match.round}</span>
            </>
          )}
          {showDateLabel && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">{match.meccaDate}</span>
            </>
          )}
        </div>

        <div className="shrink-0 flex items-center gap-1.5">
          {isLive ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-rose-600 dark:text-rose-400">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
              <span>{match.statusText}</span>
            </span>
          ) : (
            <span
              className={
                isFinished
                  ? 'text-slate-500 dark:text-slate-400'
                  : isPostponed
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-700 dark:text-emerald-300 font-medium'
              }
            >
              {match.statusText}
            </span>
          )}
        </div>
      </div>

      {/* Main Matchup & Scoreboard */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        {/* Home Team */}
        <div className="flex items-center justify-end gap-2.5 min-w-0">
          <span
            dir="auto"
            className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate text-left"
          >
            {match.home.name}
          </span>
          <TeamBadge name={match.home.name} logo={match.home.logo} />
        </div>

        {/* Center Score / Kickoff Mecca Time */}
        <div className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#090B0F] border border-slate-200 dark:border-white/[0.07] min-w-[92px] text-center">
          {hasScore && (isLive || isFinished) ? (
            <div className="flex flex-col items-center">
              <div className="font-mono tabular-nums text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-wider">
                <span>{match.home.score}</span>
                <span className="mx-1.5 text-slate-400 dark:text-slate-500">-</span>
                <span>{match.away.score}</span>
              </div>
              <span className="font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400">
                {match.meccaTime12Ar}
              </span>
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <span className="font-mono tabular-nums text-sm sm:text-base font-bold text-amber-600 dark:text-amber-400">
                {match.meccaTime12Ar}
              </span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">بتوقيت مكة</span>
            </div>
          )}
        </div>

        {/* Away Team */}
        <div className="flex items-center justify-start gap-2.5 min-w-0">
          <TeamBadge name={match.away.name} logo={match.away.logo} />
          <span
            dir="auto"
            className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate text-right"
          >
            {match.away.name}
          </span>
        </div>
      </div>

      {/* Bottom Broadcast Info & Matched / Free App Channels */}
      <div className="pt-2.5 border-t border-slate-200 dark:border-white/[0.06] space-y-2">
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="truncate">
            {match.channel
              ? `القناة الناقلة: ${match.channel}`
              : 'التوقيت: مكة المكرمة (UTC+3)'}
          </span>
          <span className="font-mono tabular-nums text-slate-500 shrink-0">
            {match.meccaTime} (UTC+3)
          </span>
        </div>

        {matchedChannel && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-white/[0.05]">
            <div className="flex items-center gap-2 min-w-0 text-xs">
              <Tv className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-slate-800 dark:text-slate-200 font-medium truncate">
                {matchedChannel.countryFlag} {matchedChannel.name}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={loadingChannelId === matchedChannel.id}
                onClick={() => onPlayChannel?.(matchedChannel.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 dark:bg-emerald-500 hover:bg-emerald-500 dark:hover:bg-emerald-400 disabled:opacity-60 text-white dark:text-slate-950 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {loadingChannelId === matchedChannel.id ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Play className="w-3 h-3 fill-current" />
                )}
                <span>مشاهدة القناة</span>
              </button>

              <a
                href={matchedChannel.appHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-700 dark:text-slate-200 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3 h-3" />
                <span>رابط مباشر</span>
              </a>
            </div>
          </div>
        )}

        {freeChannels.length > 0 && (
          <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.05] space-y-1.5">
            <p className="text-[11px] text-emerald-700 dark:text-emerald-300/90 font-medium">
              قنوات مجانية في التطبيق تبث تغطية البطولة:
            </p>
            <div className="flex flex-col gap-1.5">
              {freeChannels.map((ch) => {
                const isLoading = loadingChannelId === ch.id;
                return (
                  <div
                    key={ch.id}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="text-slate-700 dark:text-slate-300 truncate min-w-0">
                      {ch.countryFlag} {ch.name}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => onPlayChannel?.(ch.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/15 dark:bg-emerald-500/20 hover:bg-emerald-500/25 dark:hover:bg-emerald-500/30 border border-emerald-500/40 disabled:opacity-60 text-emerald-800 dark:text-emerald-200 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isLoading ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Play className="w-3 h-3 fill-current" />
                        )}
                        <span>تشغيل</span>
                      </button>

                      <a
                        href={ch.appHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-100 dark:bg-white/[0.05] hover:bg-slate-200 dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-300 text-[11px] transition-colors whitespace-nowrap shrink-0"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>رابط القناة</span>
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
