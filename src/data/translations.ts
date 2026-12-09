export const ARAB_COUNTRY_CODES = new Set([
  'SA', 'AE', 'EG', 'QA', 'KW', 'BH', 'OM', 'JO', 'LB', 'SY',
  'IQ', 'PS', 'YE', 'SD', 'LY', 'TN', 'DZ', 'MA', 'MR', 'SO',
  'DJ', 'KM',
]);

export const CATEGORY_TRANSLATIONS: Record<string, string> = {
  all: 'جميع التصنيفات',
  general: 'عامة',
  news: 'إخبارية',
  sports: 'رياضية',
  movies: 'أفلام',
  series: 'مسلسلات',
  documentary: 'وثائقية',
  kids: 'أطفال',
  animation: 'رسوم متحركة',
  music: 'موسيقى',
  entertainment: 'ترفيهية',
  religious: 'دينية',
  education: 'تعليمية',
  culture: 'ثقافية',
  business: 'اقتصاد وأعمال',
  science: 'علوم وتقنية',
  cooking: 'طبخ ومأكولات',
  lifestyle: 'نمط الحياة',
  family: 'عائلية',
  comedy: 'كوميديا',
  classic: 'كلاسيكية',
  travel: 'سفر وسياحة',
  weather: 'طقس',
  shop: 'تسوق',
  auto: 'سيارات',
  outdoor: 'طبيعة ورحلات',
  relax: 'استرخاء',
  legislative: 'برلمانية وحكومية',
  public: 'خدمة عامة',
  interactive: 'تفاعلية',
  radio: 'راديو مرئي',
  sport: 'sport',
  bein_sports: 'قنوات beIN Sports',
  premier_league_free: 'الدوري الإنجليزي (مجاني)',
  geo_restricted: 'مشفرة إقليمياً',
  undefined: 'متنوعة',
};

const EXTRA_COUNTRY_AR: Record<string, string> = {
  PS: 'فلسطين',
  XK: 'كوسوفو',
  TW: 'تايوان',
  HK: 'هونغ كونغ',
  MO: 'ماكاو',
  UK: 'المملكة المتحدة',
  INT: 'دولية',
};

let regionDisplayNames: Intl.DisplayNames | null = null;
try {
  regionDisplayNames = new Intl.DisplayNames(['ar'], { type: 'region' });
} catch {
  regionDisplayNames = null;
}

export function getCountryNameAr(code: string, fallbackEn: string): string {
  const upper = code.toUpperCase();
  if (EXTRA_COUNTRY_AR[upper]) {
    return EXTRA_COUNTRY_AR[upper];
  }
  if (regionDisplayNames) {
    try {
      const translated = regionDisplayNames.of(upper);
      if (translated && translated !== upper) {
        return translated;
      }
    } catch {
      // Fall back to English name if code is non-standard
    }
  }
  return fallbackEn;
}

export function getCategoryNameAr(id: string, fallbackEn?: string): string {
  const key = id.toLowerCase();
  return CATEGORY_TRANSLATIONS[key] || fallbackEn || id;
}
