import { useMemo, useState } from 'react';
import { Globe2, Search, X } from 'lucide-react';
import type { TvCountry } from '../types/tv';

interface CountrySidebarProps {
  countries: TvCountry[];
  totalChannels: number;
  arabChannelCount: number;
  selectedCountry: string;
  onSelectCountry: (code: string) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export function CountrySidebar({
  countries,
  totalChannels,
  arabChannelCount,
  selectedCountry,
  onSelectCountry,
  isOpenMobile,
  onCloseMobile,
}: CountrySidebarProps) {
  const [countryQuery, setCountryQuery] = useState('');

  const filteredCountries = useMemo(() => {
    const q = countryQuery.trim().toLowerCase();
    if (!q) return countries;
    return countries.filter(
      (c) =>
        c.nameAr.toLowerCase().includes(q) ||
        c.nameEn.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q),
    );
  }, [countries, countryQuery]);

  const handlePick = (code: string) => {
    onSelectCountry(code);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0E1117] border-l border-white/[0.08]">
      <div className="p-4 border-b border-white/[0.08] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Globe2 className="w-4 h-4 text-amber-400 shrink-0" />
          <h2 className="font-display text-sm font-semibold text-white truncate">
            القنوات حسب الدولة
          </h2>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="إغلاق قائمة الدول"
          className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Country Search */}
      <div className="p-3 border-b border-white/[0.06]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={countryQuery}
            onChange={(e) => setCountryQuery(e.target.value)}
            placeholder="ابحث عن دولة..."
            className="w-full bg-[#151A24] border border-white/[0.08] rounded-lg pr-8 pl-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500/60"
          />
        </div>
      </div>

      {/* Quick Global / Arab Presets */}
      <div className="p-2.5 space-y-1 border-b border-white/[0.06]">
        <button
          type="button"
          onClick={() => handlePick('ALL')}
          className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            selectedCountry === 'ALL'
              ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
              : 'text-slate-300 hover:bg-white/[0.05] border border-transparent'
          }`}
        >
          <span className="flex items-center gap-2 truncate">
            <span aria-hidden="true">🌐</span>
            <span className="truncate">جميع دول العالم</span>
          </span>
          <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
            {totalChannels.toLocaleString('en-US')}
          </span>
        </button>

        <button
          type="button"
          onClick={() => handlePick('ARAB')}
          className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            selectedCountry === 'ARAB'
              ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
              : 'text-slate-300 hover:bg-white/[0.05] border border-transparent'
          }`}
        >
          <span className="flex items-center gap-2 truncate">
            <span aria-hidden="true">🌍</span>
            <span className="truncate">الدول العربية</span>
          </span>
          <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
            {arabChannelCount.toLocaleString('en-US')}
          </span>
        </button>
      </div>

      {/* Scrollable Countries List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {filteredCountries.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-8">
            لم يتم العثور على دولة مطابقة
          </p>
        ) : (
          filteredCountries.map((country) => {
            const active = selectedCountry === country.code;
            return (
              <button
                key={country.code}
                type="button"
                onClick={() => handlePick(country.code)}
                title={`${country.nameAr} (${country.nameEn})`}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                  active
                    ? 'bg-amber-500/15 text-amber-300 font-semibold border border-amber-500/30'
                    : 'text-slate-300 hover:bg-white/[0.04] hover:text-white border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className="text-base leading-none shrink-0" aria-hidden="true">
                    {country.flag}
                  </span>
                  <span className="truncate">{country.nameAr}</span>
                </span>
                <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                  {country.channelCount.toLocaleString('en-US')}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sticky Sidebar */}
      <aside className="hidden lg:block w-[272px] shrink-0 h-[calc(100vh-61px)] sticky top-[61px]">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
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
