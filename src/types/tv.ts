export interface StreamSource {
  id: string;
  url: string;
  quality: string | null;
  title: string | null;
  isHttps: boolean;
  labels: string[];
  referer?: string | null;
}

export type ContentRating = 'general' | 'movies_clips';

export interface TvChannel {
  id: string;
  name: string;
  altNames: string[];
  country: string;
  countryNameAr: string;
  countryFlag: string;
  categories: string[];
  logo: string | null;
  website: string | null;
  streams: StreamSource[];
  contentRating?: ContentRating;
  isGeoRestricted?: boolean;
  hasOpenStream?: boolean;
  languages?: string[];
}

export interface TvCountry {
  code: string;
  nameEn: string;
  nameAr: string;
  flag: string;
  channelCount: number;
  isArab: boolean;
  continent: string;
}

export interface TvContinent {
  code: string;
  nameAr: string;
  icon: string;
  channelCount: number;
  countryCount: number;
}

export interface TvArabRegion {
  code: string;
  nameAr: string;
  icon: string;
  channelCount: number;
  countryCount: number;
}

export interface TvLanguageMeta {
  code: string;
  nameAr: string;
  channelCount: number;
}

export interface TvCategory {
  id: string;
  nameEn: string;
  nameAr: string;
  channelCount: number;
}

export interface CatalogMeta {
  countries: TvCountry[];
  continents: TvContinent[];
  arabRegions: TvArabRegion[];
  languages: TvLanguageMeta[];
  categories: TvCategory[];
  totalChannels: number;
  totalStreams: number;
  arabChannelCount: number;
  updatedAt: string;
}

export interface ChannelsResponse {
  items: TvChannel[];
  total: number;
  page: number;
  totalPages: number;
}

export interface FreeMovie {
  id: string;
  title: string;
  year: string | null;
  description: string | null;
  genre: string;
  poster: string;
  downloads: number;
  durationText?: string | null;
  channelName?: string | null;
  publishedAtMs?: number | null;
  publishedLabelAr?: string | null;
}

export interface MoviesResponse {
  items: FreeMovie[];
  total: number;
  page: number;
  totalPages: number;
}

export interface MovieStreamInfo {
  id: string;
  streamUrl: string;
  durationSeconds: number | null;
  quality: string | null;
}

export type MatchState = 'live' | 'upcoming' | 'finished' | 'postponed';

export interface MatchTeam {
  name: string;
  logo: string | null;
  score: number | null;
}

export interface MatchedBroadcastChannel {
  id: string;
  name: string;
  logo: string | null;
  countryFlag: string;
  streamUrl: string | null;
  isYoutube: boolean;
  appHref: string;
}

export interface FootballMatch {
  id: string;
  leagueId: string;
  leagueNameAr: string;
  leagueLogo: string | null;
  round: string | null;
  status: MatchState;
  statusText: string;
  kickoffUtcIso: string;
  meccaDate: string;
  meccaTime: string;
  meccaTime12Ar: string;
  channel: string | null;
  matchedChannel?: MatchedBroadcastChannel | null;
  freeChannels?: MatchedBroadcastChannel[];
  home: MatchTeam;
  away: MatchTeam;
}

export interface MatchLeagueMeta {
  id: string;
  nameAr: string;
  countryAr: string;
  matchCount: number;
  liveCount: number;
}

export interface MatchesResponse {
  dateMecca: string;
  range: 'day' | 'week';
  serverTimeMecca: string;
  leagues: MatchLeagueMeta[];
  items: FootballMatch[];
  total: number;
  updatedAt: string;
}

export type IptvMediaType = 'live' | 'vod' | 'series';

export interface IptvAccountStatus {
  connected: boolean;
  saved: boolean;
  source: 'env' | 'session' | 'none';
  serverUrl: string | null;
  username: string | null;
  status: string | null;
  expiresAtIso: string | null;
  expiresLabel: string | null;
  maxConnections: number | null;
  activeConnections: number | null;
  liveCount: number;
  vodCount: number;
  seriesCount: number;
}

export interface IptvCategory {
  id: string;
  name: string;
  itemCount: number;
}

export interface IptvItem {
  id: string;
  mediaType: IptvMediaType;
  title: string;
  categoryId: string;
  categoryName: string;
  poster: string | null;
  streamUrl: string | null;
  extension: string;
  rating: string | null;
  year: string | null;
  plot: string | null;
  genre: string | null;
  epgChannelId: string | null;
  addedAt: number | null;
}

export interface IptvCategoriesResponse {
  mediaType: IptvMediaType;
  categories: IptvCategory[];
  totalItems: number;
}

export interface IptvItemsResponse {
  mediaType: IptvMediaType;
  items: IptvItem[];
  total: number;
  page: number;
  totalPages: number;
}

export interface IptvEpisode {
  id: string;
  episodeNum: number;
  seasonNum: number;
  title: string;
  duration: string | null;
  poster: string | null;
  streamUrl: string;
  extension: string;
}

export interface IptvSeasonGroup {
  seasonNumber: number;
  label: string;
  episodes: IptvEpisode[];
}

export interface IptvSeriesDetails {
  id: string;
  title: string;
  poster: string | null;
  cover: string | null;
  plot: string | null;
  genre: string | null;
  cast: string | null;
  director: string | null;
  year: string | null;
  rating: string | null;
  seasons: IptvSeasonGroup[];
}

export interface ActiveIptvPlayback {
  id: string;
  mediaType: IptvMediaType;
  title: string;
  subtitle: string | null;
  poster: string | null;
  streamUrl: string;
  extension: string;
  isLive: boolean;
}

