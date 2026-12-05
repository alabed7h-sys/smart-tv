export interface StreamSource {
  id: string;
  url: string;
  quality: string | null;
  title: string | null;
  isHttps: boolean;
  labels: string[];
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
}

export interface TvCountry {
  code: string;
  nameEn: string;
  nameAr: string;
  flag: string;
  channelCount: number;
  isArab: boolean;
}

export interface TvCategory {
  id: string;
  nameEn: string;
  nameAr: string;
  channelCount: number;
}

export interface CatalogMeta {
  countries: TvCountry[];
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

