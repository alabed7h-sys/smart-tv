export interface StreamSource {
  id: string;
  url: string;
  proxyUrl?: string;
  quality: string | null;
  title: string | null;
  isHttps: boolean;
  labels: string[];
}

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

export interface IptvGroup {
  id: string;
  name: string;
  channelCount: number;
}

export interface IptvAccount {
  id: string;
  name: string;
  sourceType: 'm3u_url' | 'xtream' | 'm3u_text';
  m3uUrl?: string;
  serverUrl?: string;
  username?: string;
  updatedAt: string;
  channels: TvChannel[];
  groups: IptvGroup[];
}

