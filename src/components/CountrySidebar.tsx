import { useMemo, useState } from 'react';
import { ChevronDown, Globe2, Search, X } from 'lucide-react';
import { getArabRegionCodes, getArabRegionNameAr } from '../data/translations';
import type { TvArabRegion, TvContinent, TvCountry } from '../types/tv';

interface CountrySidebarProps {
  continents: TvContinent[];
  arabRegions: TvArabRegion[];
  countries: TvCountry[];
  totalChannels: number;
  arabChannelCount: number;
  selectedCountry: string;
  onSelectCountry: (code: string) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export function CountrySidebar({
  continents,
  arabRegions,
  countries,
  totalChannels,
  arabChannelCount,
  selectedCountry,
  onSelectCountry,
  isOpenMobile,
  onCloseMobile,
}: CountrySidebarProps) {
  const [countryQuery, setCountryQuery] = useState('');

  const activeArabRegionSet = useMemo(
    () => getArabRegionCodes(selectedCountry),
    [selectedCountry],
  );

  const activeContinentCode = useMemo(() => {
    if (selectedCountry.startsWith('CONT_')) return selectedCountry;
    if (selectedCountry === 'ALL' || selectedCountry === 'ARAB' || activeArabRegionSet) return null;
    const found = countries.find((c) => c.code === selectedCountry);
    return found?.continent || null;
  }, [selectedCountry, countries, activeArabRegionSet]);

  const filteredCountries = useMemo(() => {
    const q = countryQuery.trim().toLowerCase();
    if (q) {
      return countries.filter(
        (c) =>
          c.nameAr.toLowerCase().includes(q) ||
          c.nameEn.toLowerCase().includes(q) ||
          c.code.toLowerCase().includes(q),
      );
    }
    if (selectedCountry === 'ARAB') {
      return countries.filter((c) => c.isArab);
    }
    if (activeArabRegionSet) {
      return countries.filter((c) => activeArabRegionSet.has(c.code));
    }
    if (activeContinentCode) {
      return countries.filter((c) => c.continent === activeContinentCode);
    }
    return countries;
  }, [countries, countryQuery, selectedCountry, activeArabRegionSet, activeContinentCode]);

  const countriesHeading = useMemo(() => {
    if (countryQuery.trim()) return 'نتائج البحث في الدول';
    if (selectedCountry === 'ARAB') return 'جميع الدول العربية';
    if (activeArabRegionSet) return getArabRegionNameAr(selectedCountry);
    if (activeContinentCode) {
      const foundCont = continents.find((ct) => ct.code === activeContinentCode);
      return foundCont ? `دول ${foundCont.nameAr}` : 'الدول';
    }
    return 'جميع الدول';
  }, [countryQuery, selectedCountry, activeArabRegionSet, activeContinentCode, continents]);

  const handlePick = (code: string) => {
    onSelectCountry(code);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-[#0B0E14] border-l border-slate-200 dark:border-white/[0.07] transition-colors">
      <div className="p-4 border-b border-slate-200 dark:border-white/[0.07] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Globe2 className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
            القنوات حسب القارات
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

      {/* Country / Continent Search */}
      <div className="p-3 border-b border-slate-200 dark:border-white/[0.06]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={countryQuery}
            onChange={(e) => setCountryQuery(e.target.value)}
            placeholder="ابحث عن قارة أو دولة..."
            className="w-full bg-slate-100 dark:bg-[#151A24] border border-slate-200 dark:border-white/[0.08] rounded-lg pr-8 pl-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
          />
        </div>
      </div>

      {/* Scrollable Sections: Global + Arab Regions + Continents + Countries */}
      <div className="flex-1 overflow-y-auto">
        <div className="p-2.5 space-y-1 border-b border-slate-200 dark:border-white/[0.07]">
          <button
            type="button"
            onClick={() => handlePick('ALL')}
            className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              selectedCountry === 'ALL'
                ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40 font-semibold'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.05] border border-transparent'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <span aria-hidden="true">🌐</span>
              <span className="truncate">جميع دول العالم</span>
            </span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
              {totalChannels.toLocaleString('en-US')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handlePick('ARAB')}
            className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              selectedCountry === 'ARAB'
                ? 'bg-emerald-500/18 text-emerald-800 dark:text-emerald-300 border border-emerald-500/45 font-semibold'
                : 'bg-emerald-50 dark:bg-[#0D1916] text-emerald-800 dark:text-emerald-200/90 hover:bg-emerald-100 dark:hover:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <span aria-hidden="true">🌍</span>
              <span className="truncate">القنوات العربية</span>
            </span>
            <span className="font-mono tabular-nums text-[11px] text-emerald-700 dark:text-emerald-300/80 shrink-0">
              {arabChannelCount.toLocaleString('en-US')}
            </span>
          </button>

          {arabRegions.length > 0 && (
            <div className="pt-1.5 mt-1.5 border-t border-slate-200/80 dark:border-white/[0.06] space-y-0.5">
              <p className="px-2.5 py-1 text-[10px] font-semibold text-slate-500 dark:text-slate-500">
                الأقاليم العربية
              </p>
              {arabRegions.map((reg) => {
                const isActive = selectedCountry === reg.code;
                return (
                  <button
                    key={reg.code}
                    type="button"
                    onClick={() => handlePick(reg.code)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/40 font-semibold'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-white border border-transparent'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span aria-hidden="true" className="shrink-0">{reg.icon}</span>
                      <span className="truncate">{reg.nameAr}</span>
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                      {reg.channelCount.toLocaleString('en-US')}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {continents.length > 0 && (
            <div className="pt-1.5 mt-1.5 border-t border-slate-200/80 dark:border-white/[0.06] space-y-0.5">
              <p className="px-2.5 py-1 text-[10px] font-semibold text-slate-500 dark:text-slate-500">
                القارات
              </p>
              {continents.map((cont) => {
                const isContinentDirect = selectedCountry === cont.code;
                const isContinentBranchActive = !isContinentDirect && activeContinentCode === cont.code;
                return (
                  <button
                    key={cont.code}
                    type="button"
                    onClick={() => handlePick(cont.code)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                      isContinentDirect
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40 font-semibold'
                        : isContinentBranchActive
                          ? 'bg-slate-100 dark:bg-white/[0.06] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.1]'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-white border border-transparent'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span aria-hidden="true" className="shrink-0">{cont.icon}</span>
                      <span className="truncate">{cont.nameAr}</span>
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                      {cont.channelCount.toLocaleString('en-US')}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Countries Breakdown (Scoped to Selected Continent / Arab Region / Search) */}
        <div className="p-2 space-y-0.5">
          <div className="px-2.5 py-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-medium truncate">{countriesHeading}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
          </div>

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
                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 font-semibold border border-amber-500/35'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-white border border-transparent'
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
    </div>
  );

  return (
    <>
      {/* Desktop Sticky Sidebar */}
      <aside className="hidden lg:block w-[272px] shrink-0 h-[calc(100vh-64px)] sticky top-[64px]">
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
            className="flex-1 bg-black/50 dark:bg-black/65 backdrop-blur-xs"
          />
        </div>
      )}
    </>
  );
}
