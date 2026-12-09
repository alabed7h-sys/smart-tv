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

export type ContinentCode =
  | 'CONT_AS'
  | 'CONT_AF'
  | 'CONT_EU'
  | 'CONT_NA'
  | 'CONT_SA'
  | 'CONT_OC'
  | 'CONT_INT';

export interface ContinentDefinition {
  code: ContinentCode;
  nameAr: string;
  icon: string;
}

export const CONTINENT_DEFINITIONS: ContinentDefinition[] = [
  { code: 'CONT_AS', nameAr: 'قارة آسيا', icon: '🌏' },
  { code: 'CONT_AF', nameAr: 'قارة أفريقيا', icon: '🌍' },
  { code: 'CONT_EU', nameAr: 'قارة أوروبا', icon: '🌍' },
  { code: 'CONT_NA', nameAr: 'أمريكا الشمالية', icon: '🌎' },
  { code: 'CONT_SA', nameAr: 'أمريكا الجنوبية', icon: '🌎' },
  { code: 'CONT_OC', nameAr: 'أوقيانوسيا', icon: '🌏' },
  { code: 'CONT_INT', nameAr: 'قنوات دولية', icon: '🛰️' },
];

const AFRICA_CODES = new Set([
  'DZ', 'AO', 'BJ', 'BW', 'BF', 'BI', 'CV', 'CM', 'CF', 'TD', 'KM', 'CG', 'CD', 'CI',
  'DJ', 'EG', 'GQ', 'ER', 'SZ', 'ET', 'GA', 'GM', 'GH', 'GN', 'GW', 'KE', 'LS', 'LR',
  'LY', 'MG', 'MW', 'ML', 'MR', 'MU', 'YT', 'MA', 'MZ', 'NA', 'NE', 'NG', 'RE', 'RW',
  'ST', 'SN', 'SC', 'SL', 'SO', 'ZA', 'SS', 'SD', 'TZ', 'TG', 'TN', 'UG', 'EH', 'ZM', 'ZW',
]);

const ASIA_CODES = new Set([
  'AF', 'AM', 'AZ', 'BH', 'BD', 'BT', 'BN', 'KH', 'CN', 'CY', 'GE', 'HK', 'IN', 'ID',
  'IR', 'IQ', 'IL', 'JP', 'JO', 'KZ', 'KP', 'KR', 'KW', 'KG', 'LA', 'LB', 'MO', 'MY',
  'MV', 'MN', 'MM', 'NP', 'OM', 'PK', 'PS', 'PH', 'QA', 'SA', 'SG', 'LK', 'SY', 'TW',
  'TJ', 'TH', 'TL', 'TR', 'TM', 'AE', 'UZ', 'VN', 'YE',
]);

const EUROPE_CODES = new Set([
  'AL', 'AD', 'AT', 'BY', 'BE', 'BA', 'BG', 'HR', 'CZ', 'DK', 'EE', 'FO', 'FI', 'FR',
  'DE', 'GI', 'GR', 'GG', 'VA', 'HU', 'IS', 'IE', 'IM', 'IT', 'JE', 'XK', 'LV', 'LI',
  'LT', 'LU', 'MT', 'MD', 'MC', 'ME', 'NL', 'MK', 'NO', 'PL', 'PT', 'RO', 'RU', 'SM',
  'RS', 'SK', 'SI', 'ES', 'SE', 'CH', 'UA', 'UK', 'GB',
]);

const NORTH_AMERICA_CODES = new Set([
  'AG', 'AI', 'AW', 'BS', 'BB', 'BZ', 'BM', 'BQ', 'VG', 'CA', 'KY', 'CR', 'CU', 'CW',
  'DM', 'DO', 'SV', 'GL', 'GD', 'GP', 'GT', 'HT', 'HN', 'JM', 'MQ', 'MX', 'MS', 'NI',
  'PA', 'PR', 'BL', 'KN', 'LC', 'MF', 'PM', 'VC', 'SX', 'TT', 'TC', 'US', 'VI',
]);

const SOUTH_AMERICA_CODES = new Set([
  'AR', 'BO', 'BR', 'CL', 'CO', 'EC', 'FK', 'GF', 'GY', 'PY', 'PE', 'SR', 'UY', 'VE',
]);

const OCEANIA_CODES = new Set([
  'AS', 'AU', 'CK', 'FJ', 'PF', 'GU', 'KI', 'MH', 'FM', 'NR', 'NC', 'NZ', 'NU', 'NF',
  'MP', 'PW', 'PG', 'PN', 'WS', 'SB', 'TK', 'TO', 'TV', 'VU', 'WF',
]);

export function getContinentForCountry(countryCode: string): ContinentCode {
  const code = countryCode.trim().toUpperCase();
  if (ASIA_CODES.has(code)) return 'CONT_AS';
  if (AFRICA_CODES.has(code)) return 'CONT_AF';
  if (EUROPE_CODES.has(code)) return 'CONT_EU';
  if (NORTH_AMERICA_CODES.has(code)) return 'CONT_NA';
  if (SOUTH_AMERICA_CODES.has(code)) return 'CONT_SA';
  if (OCEANIA_CODES.has(code)) return 'CONT_OC';
  return 'CONT_INT';
}

export function getContinentNameAr(continentCode: string): string {
  const found = CONTINENT_DEFINITIONS.find((c) => c.code === continentCode);
  return found ? found.nameAr : continentCode;
}

export function getCategoryNameAr(id: string, fallbackEn?: string): string {
  const key = id.toLowerCase();
  const pkg = CHANNEL_PACKAGES.find((p) => p.id === key);
  if (pkg) return pkg.nameAr;
  return CATEGORY_TRANSLATIONS[key] || fallbackEn || id;
}

export interface ChannelPackageDef {
  id: string;
  nameEn: string;
  nameAr: string;
  sourceCategories: string[];
}

export const CHANNEL_PACKAGES: ChannelPackageDef[] = [
  {
    id: 'grp_news',
    nameEn: 'News & Business',
    nameAr: 'الأخبار والاقتصاد',
    sourceCategories: ['news', 'business', 'weather', 'legislative', 'public'],
  },
  {
    id: 'grp_sports',
    nameEn: 'Sports',
    nameAr: 'الرياضة',
    sourceCategories: ['sports', 'sport'],
  },
  {
    id: 'grp_movies',
    nameEn: 'Movies & Series',
    nameAr: 'الأفلام والمسلسلات',
    sourceCategories: ['movies', 'series', 'classic', 'comedy'],
  },
  {
    id: 'grp_kids',
    nameEn: 'Kids & Animation',
    nameAr: 'الأطفال والأنمي',
    sourceCategories: ['kids', 'animation', 'family'],
  },
  {
    id: 'grp_docs',
    nameEn: 'Documentary & Knowledge',
    nameAr: 'الوثائقيات والمعرفة',
    sourceCategories: ['documentary', 'science', 'education', 'culture', 'outdoor'],
  },
  {
    id: 'grp_islamic',
    nameEn: 'Islamic & Quran',
    nameAr: 'الإسلامية والقرآن',
    sourceCategories: ['religious'],
  },
  {
    id: 'grp_entertainment',
    nameEn: 'Entertainment & Lifestyle',
    nameAr: 'الترفيه والمنوعات',
    sourceCategories: ['entertainment', 'lifestyle', 'cooking', 'travel', 'auto', 'shop', 'interactive'],
  },
  {
    id: 'grp_music',
    nameEn: 'Music & Radio',
    nameAr: 'الموسيقى والراديو',
    sourceCategories: ['music', 'relax', 'radio'],
  },
  {
    id: 'grp_general',
    nameEn: 'General',
    nameAr: 'القنوات العامة',
    sourceCategories: ['general', 'undefined'],
  },
];

export type ArabRegionCode = 'ARAB_GULF' | 'ARAB_NILE' | 'ARAB_LEVANT' | 'ARAB_MAGHREB';

export interface ArabRegionDefinition {
  code: ArabRegionCode;
  nameAr: string;
  icon: string;
  countries: Set<string>;
}

export const ARAB_SUBREGIONS: ArabRegionDefinition[] = [
  {
    code: 'ARAB_GULF',
    nameAr: 'دول الخليج العربي',
    icon: '🌴',
    countries: new Set(['SA', 'AE', 'KW', 'QA', 'BH', 'OM']),
  },
  {
    code: 'ARAB_NILE',
    nameAr: 'مصر والسودان',
    icon: '🏺',
    countries: new Set(['EG', 'SD']),
  },
  {
    code: 'ARAB_LEVANT',
    nameAr: 'بلاد الشام والعراق',
    icon: '🏛️',
    countries: new Set(['JO', 'LB', 'SY', 'PS', 'IQ']),
  },
  {
    code: 'ARAB_MAGHREB',
    nameAr: 'المغرب العربي',
    icon: '🧭',
    countries: new Set(['MA', 'DZ', 'TN', 'LY', 'MR']),
  },
];

export function getArabRegionCodes(regionCode: string): Set<string> | null {
  const found = ARAB_SUBREGIONS.find((r) => r.code === regionCode);
  return found ? found.countries : null;
}

export function getArabRegionNameAr(regionCode: string): string {
  const found = ARAB_SUBREGIONS.find((r) => r.code === regionCode);
  return found ? found.nameAr : regionCode;
}

export interface LanguageDefinition {
  code: string;
  nameAr: string;
  iso3Codes: string[];
}

export const LANGUAGE_DEFINITIONS: LanguageDefinition[] = [
  { code: 'ar', nameAr: 'العربية', iso3Codes: ['ara', 'arb', 'arz', 'ary', 'apc', 'ajp', 'acm', 'acw'] },
  { code: 'en', nameAr: 'الإنجليزية', iso3Codes: ['eng'] },
  { code: 'fr', nameAr: 'الفرنسية', iso3Codes: ['fra', 'fre'] },
  { code: 'tr', nameAr: 'التركية', iso3Codes: ['tur'] },
  { code: 'es', nameAr: 'الإسبانية', iso3Codes: ['spa'] },
  { code: 'de', nameAr: 'الألمانية', iso3Codes: ['deu', 'ger'] },
  { code: 'it', nameAr: 'الإيطالية', iso3Codes: ['ita'] },
  { code: 'pt', nameAr: 'البرتغالية', iso3Codes: ['por'] },
  { code: 'ru', nameAr: 'الروسية', iso3Codes: ['rus'] },
  { code: 'fa', nameAr: 'الفارسية', iso3Codes: ['fas', 'per', 'pes', 'prs'] },
  { code: 'ur', nameAr: 'الأردية', iso3Codes: ['urd'] },
  { code: 'hi', nameAr: 'الهندية', iso3Codes: ['hin'] },
];

const ISO3_TO_LANG = new Map<string, string>();
for (const def of LANGUAGE_DEFINITIONS) {
  for (const iso of def.iso3Codes) {
    ISO3_TO_LANG.set(iso, def.code);
  }
}

export function mapIso3ToLanguageCode(iso3: string): string | null {
  return ISO3_TO_LANG.get(iso3.trim().toLowerCase()) || null;
}

export function getLanguageNameAr(code: string): string {
  const found = LANGUAGE_DEFINITIONS.find((l) => l.code === code);
  return found ? found.nameAr : code;
}

