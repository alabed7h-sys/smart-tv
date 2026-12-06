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
      <div className="h-9 w-9 rounded-lg bg-[#090D13] border border-white/[0.08] flex items-center justify-center shrink-0 text-slate-400">
        <Shield className="w-4 h-4" />
      </div>
    );
  }

  return (
    <div className="h-9 w-9 rounded-lg bg-white/[0.05] border border-white/[0.08] p-1 flex items-center justify-center shrink-0 overflow-hidden">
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
  isLoadingChannel?: boolean;
}

export function MatchCard({
  match,
  showDateLabel = false,
  onPlayChannel,
  isLoadingChannel = false,
}: MatchCardProps) {
  const isLive = match.status === 'live';
  const isFinished = match.status === 'finished';
  const isPostponed = match.status === 'postponed';

  const hasScore = match.home.score !== null && match.away.score !== null;
  const matchedChannel = match.matchedChannel ?? null;

  const containerClass = isLive
    ? 'bg-[#0D1A16] border-emerald-500/40'
    : 'bg-[#11151C] border-white/[0.08] hover:border-white/[0.18]';

  return (
    <article
      className={`rounded-xl border transition-colors p-4 flex flex-col gap-3 ${containerClass}`}
    >
      {/* Top Unboxed Metadata Row */}
      <div className="flex items-center justify-between gap-3 text-[11px] text-slate-400 border-b border-white/[0.06] pb-2.5">
        <div className="flex items-center gap-1.5 min-w-0 truncate">
          <span className="font-medium text-slate-300 truncate">{match.leagueNameAr}</span>
          {match.round && (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate">{match.round}</span>
            </>
          )}
          {showDateLabel && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-400">{match.meccaDate}</span>
            </>
          )}
        </div>

        <div className="shrink-0 flex items-center gap-1.5">
          {isLive ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-rose-400">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
              <span>{match.statusText}</span>
            </span>
          ) : (
            <span
              className={
                isFinished
                  ? 'text-slate-400'
                  : isPostponed
                    ? 'text-amber-400'
                    : 'text-emerald-300 font-medium'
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
            className="text-xs sm:text-sm font-semibold text-white truncate text-left"
          >
            {match.home.name}
          </span>
          <TeamBadge name={match.home.name} logo={match.home.logo} />
        </div>

        {/* Center Score / Kickoff Mecca Time */}
        <div className="px-3 py-1.5 rounded-lg bg-[#090B0F] border border-white/[0.07] min-w-[92px] text-center">
          {hasScore && (isLive || isFinished) ? (
            <div className="flex flex-col items-center">
              <div className="font-mono tabular-nums text-base sm:text-lg font-bold text-white tracking-wider">
                <span>{match.home.score}</span>
                <span className="mx-1.5 text-slate-500">-</span>
                <span>{match.away.score}</span>
              </div>
              <span className="font-mono tabular-nums text-[10px] text-slate-400">
                {match.meccaTime12Ar}
              </span>
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <span className="font-mono tabular-nums text-sm sm:text-base font-bold text-amber-400">
                {match.meccaTime12Ar}
              </span>
              <span className="text-[10px] text-slate-400">بتوقيت مكة</span>
            </div>
          )}
        </div>

        {/* Away Team */}
        <div className="flex items-center justify-start gap-2.5 min-w-0">
          <TeamBadge name={match.away.name} logo={match.away.logo} />
          <span
            dir="auto"
            className="text-xs sm:text-sm font-semibold text-white truncate text-right"
          >
            {match.away.name}
          </span>
        </div>
      </div>

      {/* Bottom Broadcast Info & Matched App Channel Link */}
      <div className="pt-2.5 border-t border-white/[0.06] space-y-2">
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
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
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-white/[0.05]">
            <div className="flex items-center gap-2 min-w-0 text-xs">
              <Tv className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="text-slate-300 truncate">
                {matchedChannel.countryFlag} {matchedChannel.name}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isLoadingChannel}
                onClick={() => onPlayChannel?.(matchedChannel.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isLoadingChannel ? (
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
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3 h-3" />
                <span>رابط مباشر</span>
              </a>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
