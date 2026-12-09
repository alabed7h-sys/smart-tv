import { useState } from 'react';
import { Tv } from 'lucide-react';

interface ChannelLogoProps {
  src: string | null;
  name: string;
  size?: 'sm' | 'md' | 'lg';
}

export function ChannelLogo({ src, name, size = 'md' }: ChannelLogoProps) {
  const [failed, setFailed] = useState(false);

  const sizeClasses =
    size === 'sm'
      ? 'h-9 w-12 rounded-md text-xs'
      : size === 'lg'
        ? 'h-14 w-20 rounded-lg text-base'
        : 'h-12 w-16 rounded-lg text-sm';

  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0] || '')
    .join('')
    .toUpperCase();

  if (!src || failed) {
    return (
      <div
        className={`${sizeClasses} shrink-0 flex flex-col items-center justify-center bg-slate-100 dark:bg-[#181D27] border border-slate-200 dark:border-white/[0.07] text-slate-600 dark:text-slate-400 font-display font-semibold select-none`}
        aria-hidden="true"
      >
        {initials ? (
          <span className="tracking-tight text-slate-700 dark:text-slate-300">{initials}</span>
        ) : (
          <Tv className="w-4 h-4 text-slate-400 dark:text-slate-500" />
        )}
      </div>
    );
  }

  return (
    <div
      className={`${sizeClasses} shrink-0 flex items-center justify-center bg-slate-800 dark:bg-[#0F131A] border border-slate-300 dark:border-white/[0.08] p-1.5 overflow-hidden`}
    >
      <img
        src={src}
        alt={`شعار ${name}`}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
        className="max-h-full max-w-full object-contain"
      />
    </div>
  );
}
