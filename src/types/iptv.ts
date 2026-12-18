export type PlaylistType = 'xtream' | 'm3u';
export type MediaKind = 'live' | 'vod' | 'series';
export type NavTab = 'home' | 'live' | 'vod' | 'series' | 'downloads' | 'favorites' | 'history' | 'playlists' | 'settings';

export interface UserProfile {
  id: string;
  name: string;
  avatar: string;
  color: string;
  isKids?: boolean;
}

export interface CustomChannelGroup {
  id: string;
  name: string;
  channelIds: string[];
}

export interface TmdbCastMember {
  name: string;
  character: string;
  profileUrl: string;
}

export interface TmdbSimilarItem {
  id: number;
  title: string;
  posterUrl: string;
  year: string;
  rating: number | null;
}

export interface TmdbDetails {
  tmdbId: number;
  title: string;
  overview: string;
  backdropUrl: string;
  posterUrl: string;
  voteAverage: number | null;
  releaseDate: string;
  genres: string[];
  runtimeMin: number | null;
  trailerKey: string;
  trailerUrl: string;
  cast: TmdbCastMember[];
  similar: TmdbSimilarItem[];
}

export interface OnlineSubtitleItem {
  id: string;
  title: string;
  language: string;
  downloads: number;
  format: string;
  source: string;
  fileId?: number;
  downloadUrl?: string;
}
export type EngineMode = 'auto' | 'remux' | 'h264';
export type VideoQuality = 'original' | '1080p' | '720p' | '480p' | '360p';

export interface AccountInfo {
  userInfo?: {
    username?: string;
    status?: string;
    auth?: number | string | boolean;
    exp_date?: string | number | null;
    is_trial?: string | number;
    active_cons?: string | number;
    max_connections?: string | number;
    created_at?: string | number;
    message?: string;
  };
  serverInfo?: {
    url?: string;
    port?: string;
    https_port?: string;
    server_protocol?: string;
    timezone?: string;
  };
}

export interface Playlist {
  id: string;
  name: string;
  type: PlaylistType;
  serverUrl?: string;
  username?: string;
  password?: string;
  m3uUrl?: string;
  localFilePath?: string;
  accountInfo?: AccountInfo;
  createdAt: number;
  lastUsedAt: number;
}

export interface PlaylistsState {
  activePlaylistId: string | null;
  items: Playlist[];
}

export interface Category {
  category_id: string;
  category_name: string;
  parent_id?: number;
}

export interface LiveStream {
  stream_id: number | string;
  name: string;
  stream_icon?: string;
  category_id?: string;
  epg_channel_id?: string;
  num?: number;
  tv_archive?: number;
  directUrl?: string;
}

export interface VodItem {
  stream_id: number | string;
  name: string;
  stream_icon?: string;
  category_id?: string;
  rating?: string | number;
  rating_5based?: number;
  added?: string;
  container_extension?: string;
  directUrl?: string;
}

export interface VodDetailResponse {
  info?: {
    movie_image?: string;
    backdrop_path?: string[];
    plot?: string;
    cast?: string;
    director?: string;
    genre?: string;
    releasedate?: string;
    duration?: string;
    duration_secs?: number;
    rating?: string | number;
    youtube_trailer?: string;
  };
  movie_data?: {
    stream_id?: number | string;
    name?: string;
    container_extension?: string;
  };
}

export interface SeriesItem {
  series_id: number | string;
  name: string;
  cover?: string;
  category_id?: string;
  plot?: string;
  cast?: string;
  director?: string;
  genre?: string;
  releaseDate?: string;
  rating?: string | number;
  last_modified?: string;
  backdrop_path?: string[];
}

export interface SeriesEpisode {
  id: string | number;
  episode_num: number | string;
  title: string;
  container_extension?: string;
  season?: number | string;
  info?: {
    movie_image?: string;
    plot?: string;
    duration?: string;
    duration_secs?: number;
    rating?: string | number;
    releasedate?: string;
  };
}

export interface SeriesInfoResponse {
  seasons?: Array<{
    season_number: number | string;
    name?: string;
    cover?: string;
    overview?: string;
  }>;
  info?: {
    name?: string;
    cover?: string;
    plot?: string;
    cast?: string;
    director?: string;
    genre?: string;
    releaseDate?: string;
    rating?: string | number;
    backdrop_path?: string[];
  };
  episodes?: Record<string, SeriesEpisode[]>;
}

export interface EpgListing {
  id?: string;
  title: string;
  description?: string;
  start?: string;
  end?: string;
  start_timestamp?: number | string;
  stop_timestamp?: number | string;
  has_archive?: number | string;
  now_playing?: number | string;
}

export interface CatalogData {
  accountInfo?: AccountInfo;
  liveCategories: Category[];
  liveStreams: LiveStream[];
  vodCategories: Category[];
  vodStreams: VodItem[];
  seriesCategories: Category[];
  seriesList: SeriesItem[];
  cachedAt?: number;
}

export interface FavoritesMap {
  live: LiveStream[];
  vod: VodItem[];
  series: SeriesItem[];
}

export interface HistoryEntry {
  key: string;
  mediaType: MediaKind | 'local';
  title: string;
  subtitle?: string;
  poster?: string;
  extension?: string;
  streamUrl: string;
  rawItem?: unknown;
  progressSec?: number;
  durationSec?: number;
  watched?: boolean;
  updatedAt: number;
}

export interface CompanionStatus {
  enabled: boolean;
  port: number;
  pin: string;
  requirePin: boolean;
  urls: string[];
  m3uUrls: string[];
}

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';

export interface DownloadTask {
  id: string;
  title: string;
  mediaType: 'vod' | 'series' | 'recording';
  url: string;
  poster?: string;
  localPosterPath?: string;
  seriesName?: string;
  seasonNumber?: number | string;
  filePath: string;
  partPath: string;
  status: DownloadStatus;
  bytesDownloaded: number;
  totalBytes: number | null;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  error: string | null;
  createdAt: number;
  completedAt: number | null;
}

export interface AudioTrackInfo {
  audioIndex: number;
  streamIndex: number;
  language: string;
  title: string;
  codec: string;
  channels: number;
}

export interface SubtitleTrackInfo {
  subtitleIndex: number;
  streamIndex: number;
  language: string;
  title: string;
  codec: string;
  isImageBased: boolean;
}

export interface MediaProbeInfo {
  duration: number | null;
  audioTracks: AudioTrackInfo[];
  subtitleTracks: SubtitleTrackInfo[];
}

export interface DvrSchedule {
  id: string;
  playlistId: string;
  channelId: string | number;
  channelName: string;
  title: string;
  streamUrl: string;
  poster?: string;
  startAt: number;
  endAt: number;
  status: 'scheduled' | 'recording' | 'completed' | 'failed' | 'cancelled';
  taskId?: string;
  error?: string;
  createdAt?: number;
}

export interface RemoteCommandPayload {
  action: 'togglePlay' | 'seek' | 'volume' | 'mute' | 'zap' | 'fullscreen' | 'close' | 'nextEpisode' | 'quality' | 'playItem';
  value?: number | string;
  mediaType?: MediaKind;
  item?: unknown;
}

export interface AppSettings {
  downloadDir: string;
  maxConcurrentDownloads: number;
  userAgent: string;
  liveStreamFormat: 'ts' | 'm3u8';
  playerEngine: EngineMode;
  defaultQuality: VideoQuality;
  ffmpegPath: string;
  companionEnabled?: boolean;
  companionPort?: number;
  companionRequirePin?: boolean;
  companionPin?: string;
  syncFolder?: string;
  cloudSyncToken?: string;
  cloudSyncGistId?: string;
  cloudSyncLastAt?: number;
  cloudSyncAuto?: boolean;
  lastCloudSyncAt?: number;
  tmdbApiKey?: string;
  openSubtitlesApiKey?: string;
  activeProfileId?: string;
  profiles?: UserProfile[];
  customChannelGroups?: Record<string, CustomChannelGroup[]>;
  kidsMode?: boolean;
  parentalEnabled?: boolean;
  parentalPin?: string;
  autoHideAdultCategories?: boolean;
  hiddenCategoryIds?: { live: string[]; vod: string[]; series: string[] };
}

export interface ToolStatus {
  ffmpegPath: string | null;
  ffprobePath: string | null;
  ffplayPath: string | null;
  vlcPath: string | null;
}

export interface PlaybackTarget {
  key: string;
  title: string;
  subtitle?: string;
  mediaType: MediaKind | 'local';
  streamUrl: string;
  isLocalFile?: boolean;
  poster?: string;
  extension?: string;
  durationSec?: number;
  startAtSec?: number;
  rawItem?: unknown;
  channelList?: LiveStream[];
  channelIndex?: number;
  channelCategories?: Category[];
  liveFavoriteIds?: string[];
  xmltvMap?: Record<string, EpgListing[]>;
  onSelectChannel?: (ch: LiveStream) => void;
  nextEpisodeTitle?: string;
  onPlayNextEpisode?: () => void;
}

export interface IptvAPI {
  windowMinimize: () => Promise<void>;
  windowMaximizeToggle: () => Promise<boolean>;
  windowClose: () => Promise<void>;
  windowIsMaximized: () => Promise<boolean>;
  onWindowMaximizedChange: (cb: (isMax: boolean) => void) => () => void;

  getProxyPort: () => Promise<number>;
  killTranscode: () => Promise<boolean>;
  probeDuration: (url: string) => Promise<number | null>;
  probeMediaInfo: (url: string) => Promise<MediaProbeInfo>;
  checkStreamHealth: (url: string) => Promise<'online' | 'offline'>;
  pickSubtitleFile: () => Promise<string | null>;
  launchExternalPlayer: (opts: { playerType: 'ffplay' | 'vlc'; streamUrl: string; title?: string }) => Promise<{ launched: string }>;
  getToolStatus: () => Promise<ToolStatus>;

  getPlaylistsState: () => Promise<PlaylistsState>;
  loginXtream: (payload: {
    id?: string;
    name: string;
    serverUrl: string;
    username: string;
    password: string;
    createdAt?: number;
  }) => Promise<PlaylistsState>;
  addM3uPlaylist: (payload: {
    id?: string;
    name: string;
    m3uUrl?: string;
    localFilePath?: string;
    createdAt?: number;
  }) => Promise<PlaylistsState>;
  activateKey: (payload: {
    id?: string;
    name?: string;
    serverUrl: string;
    activationKey: string;
    desiredUsername?: string;
    createdAt?: number;
  }) => Promise<PlaylistsState>;
  setActivePlaylist: (id: string) => Promise<PlaylistsState>;
  deletePlaylist: (id: string) => Promise<PlaylistsState>;
  pickM3uFile: () => Promise<string | null>;

  loadCatalog: (playlistId: string, forceRefresh?: boolean) => Promise<CatalogData>;
  onCatalogRefreshed?: (cb: (payload: { playlistId: string; catalog: CatalogData }) => void) => () => void;
  getVodInfo: (playlistId: string, vodId: string | number) => Promise<VodDetailResponse | null>;
  getSeriesInfo: (playlistId: string, seriesId: string | number) => Promise<SeriesInfoResponse | null>;
  getShortEpg: (playlistId: string, streamId: string | number) => Promise<EpgListing[]>;
  getSimpleEpg: (playlistId: string, streamId: string | number) => Promise<EpgListing[]>;
  getXmltvEpg: (playlistId: string, forceRefresh?: boolean) => Promise<Record<string, EpgListing[]>>;

  getFavorites: (playlistId: string) => Promise<FavoritesMap>;
  toggleFavorite: (playlistId: string, mediaType: MediaKind, item: unknown) => Promise<{ favorites: FavoritesMap; added: boolean }>;
  reorderFavorites: (playlistId: string, mediaType: MediaKind, orderedList: unknown[]) => Promise<FavoritesMap>;
  onFavoritesUpdate: (cb: (payload: { playlistId: string; favorites: FavoritesMap }) => void) => () => void;
  getHistory: (playlistId: string) => Promise<HistoryEntry[]>;
  recordHistory: (playlistId: string, entry: Omit<HistoryEntry, 'updatedAt'>) => Promise<HistoryEntry[]>;
  toggleWatched: (playlistId: string, entryMeta: Partial<HistoryEntry> & { key: string; mediaType: MediaKind | 'local'; title: string; streamUrl: string }) => Promise<HistoryEntry[]>;
  removeHistoryItem: (playlistId: string, key: string) => Promise<HistoryEntry[]>;
  clearHistory: (playlistId: string) => Promise<HistoryEntry[]>;

  getCompanionStatus: () => Promise<CompanionStatus>;
  setCompanionEnabled: (enabled: boolean) => Promise<CompanionStatus>;
  updateCompanionConfig: (opts: { requirePin?: boolean; regeneratePin?: boolean }) => Promise<CompanionStatus>;
  exportFavoritesM3u: (playlistId: string) => Promise<{ filePath: string; count: number } | null>;
  exportSyncFile: (playlistId: string) => Promise<{ filePath: string } | null>;
  importSyncFile: (playlistId: string) => Promise<{ favorites: FavoritesMap; history: HistoryEntry[] } | null>;
  pickSyncFolder: (playlistId: string) => Promise<AppSettings | null>;
  syncNowWithFolder: (playlistId: string) => Promise<{ favorites: FavoritesMap; history: HistoryEntry[] } | null>;
  syncNowWithCloud: (playlistId: string) => Promise<{ gistId: string; updatedAt: number; favorites: FavoritesMap; history: HistoryEntry[] }>;
  sendRemoteStatus: (state: Record<string, unknown>) => void;
  onRemoteCommand: (cb: (cmd: RemoteCommandPayload) => void) => () => void;
  saveScreenshot: (opts: { dataUrl?: string; streamUrl?: string; currentTime?: number; title?: string }) => Promise<{ filePath: string }>;
  searchOnlineSubtitles: (opts: { title: string; lang?: string }) => Promise<OnlineSubtitleItem[]>;
  downloadOnlineSubtitle: (item: OnlineSubtitleItem) => Promise<{ filePath: string; format: string }>;
  getTmdbDetails: (opts: { mediaType: 'movie' | 'tv'; title: string; year?: string }) => Promise<TmdbDetails | null>;
  upsertProfile: (profile: Partial<UserProfile>) => Promise<AppSettings>;
  deleteProfile: (id: string) => Promise<AppSettings>;
  switchProfile: (id: string) => Promise<AppSettings>;
  getCustomGroups: (playlistId: string) => Promise<CustomChannelGroup[]>;
  saveCustomGroup: (playlistId: string, group: Partial<CustomChannelGroup>) => Promise<CustomChannelGroup[]>;
  deleteCustomGroup: (playlistId: string, groupId: string) => Promise<CustomChannelGroup[]>;
  onCloudSynced: (cb: (data: { playlistId: string; gistId?: string }) => void) => () => void;

  getDvrSchedules: () => Promise<DvrSchedule[]>;
  addDvrSchedule: (sched: Omit<DvrSchedule, 'id' | 'status' | 'createdAt'>) => Promise<DvrSchedule[]>;
  deleteDvrSchedule: (id: string) => Promise<DvrSchedule[]>;
  onDvrUpdate: (cb: (list: DvrSchedule[]) => void) => () => void;

  getDownloads: () => Promise<DownloadTask[]>;
  enqueueDownload: (item: {
    title: string;
    url: string;
    ext?: string;
    mediaType?: 'vod' | 'series';
    poster?: string;
    subFolder?: string;
    seriesName?: string;
    seasonNumber?: number | string;
  }) => Promise<DownloadTask>;
  enqueueBatch: (items: Array<{
    title: string;
    url: string;
    ext?: string;
    mediaType?: 'vod' | 'series';
    poster?: string;
    subFolder?: string;
    seriesName?: string;
    seasonNumber?: number | string;
  }>) => Promise<DownloadTask[]>;
  pauseDownload: (id: string) => Promise<void>;
  resumeDownload: (id: string) => Promise<void>;
  cancelDownload: (id: string) => Promise<void>;
  removeDownload: (id: string, deleteFile?: boolean) => Promise<void>;
  clearCompletedDownloads: () => Promise<void>;
  startRecording: (opts: { title: string; url: string; poster?: string }) => Promise<DownloadTask>;
  stopRecording: (id: string) => Promise<void>;
  showItemInFolder: (filePath: string) => Promise<void>;
  openDownloadFolder: () => Promise<void>;
  onDownloadsUpdate: (cb: (tasks: DownloadTask[]) => void) => () => void;

  getSettings: () => Promise<AppSettings>;
  saveSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  pickDownloadDir: () => Promise<AppSettings | null>;
  pickFfmpegFile: () => Promise<AppSettings | null>;

  checkForUpdates: () => Promise<{ hasUpdate: boolean; currentVersion: string; latestVersion: string; message: string }>;
  applyUpdate: () => Promise<{ success: boolean; message: string }>;
}

declare global {
  interface Window {
    iptvAPI: IptvAPI;
  }
}

export function buildClientStreamUrl(
  playlist: Playlist,
  mediaType: MediaKind,
  item: { stream_id?: number | string; id?: number | string; container_extension?: string; directUrl?: string },
  liveFormat: 'ts' | 'm3u8' = 'ts'
): string {
  if (item.directUrl) {
    return item.directUrl;
  }
  if (!playlist || playlist.type === 'm3u' || !playlist.serverUrl) {
    return '';
  }
  const base = playlist.serverUrl.replace(/\/+$/, '');
  const user = encodeURIComponent(playlist.username || '');
  const pass = encodeURIComponent(playlist.password || '');

  if (mediaType === 'live') {
    return `${base}/live/${user}/${pass}/${item.stream_id}.${liveFormat === 'm3u8' ? 'm3u8' : 'ts'}`;
  }
  if (mediaType === 'vod') {
    const ext = item.container_extension || 'mp4';
    return `${base}/movie/${user}/${pass}/${item.stream_id}.${ext}`;
  }
  const ext = item.container_extension || 'mp4';
  return `${base}/series/${user}/${pass}/${item.id}.${ext}`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : idx === 1 ? 1 : 2)} ${units[idx]}`;
}

export function parseDurationSeconds(
  durationSecs?: number | string | null,
  durationStr?: string | null
): number | undefined {
  const num = Number(durationSecs);
  if (Number.isFinite(num) && num > 0) {
    return Math.round(num);
  }
  if (!durationStr || typeof durationStr !== 'string') return undefined;
  const trimmed = durationStr.trim();
  const hmsMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (hmsMatch) {
    if (hmsMatch[3] !== undefined) {
      const h = parseInt(hmsMatch[1], 10);
      const m = parseInt(hmsMatch[2], 10);
      const s = parseInt(hmsMatch[3], 10);
      return h * 3600 + m * 60 + s;
    }
    const m = parseInt(hmsMatch[1], 10);
    const s = parseInt(hmsMatch[2], 10);
    return m * 60 + s;
  }
  const minMatch = /(\d+)\s*(?:min|m)\b/i.exec(trimmed);
  if (minMatch) {
    return parseInt(minMatch[1], 10) * 60;
  }
  return undefined;
}

export function getHistoryResumeTime(entry?: HistoryEntry): number {
  const progress = entry?.progressSec ?? 0;
  return Number.isFinite(progress) && progress > 0 && (!entry?.durationSec || progress < entry.durationSec)
    ? progress
    : 0;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatExpiry(expDate: string | number | null | undefined): string {
  if (!expDate || expDate === '0' || expDate === 0) return 'Unlimited / Never';
  const ts = Number(expDate);
  if (!Number.isFinite(ts) || ts <= 0) return String(expDate);
  const ms = ts > 1e12 ? ts : ts * 1000;
  return new Date(ms).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

export function normalizeSearchText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSeriesSearch(text: string): string {
  return normalizeSearchText(text).replace(/['’‘ʼ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function normalizeSeriesDetails(info: SeriesInfoResponse | null): SeriesInfoResponse | null {
  if (!info?.episodes) return info;
  const seasons = new Map<string, SeriesEpisode[]>();
  const add = (value: unknown, groupSeason?: string) => {
    if (!value || typeof value !== 'object' || !('id' in value) || value.id == null) return;
    const episode = value as SeriesEpisode;
    const season = String(groupSeason ?? episode.season ?? '1').trim() || '1';
    const list = seasons.get(season) ?? [];
    list.push(episode);
    seasons.set(season, list);
  };
  if (Array.isArray(info.episodes)) {
    info.episodes.forEach((episode) => add(episode));
  } else {
    for (const [season, group] of Object.entries(info.episodes)) {
      if (!group || typeof group !== 'object') continue;
      for (const episode of Object.values(group)) add(episode, season);
    }
  }
  return {
    ...info,
    episodes: Object.fromEntries(
      Array.from(seasons, ([season, episodes]) => [
        season,
        episodes.sort((a, b) => Number(a.episode_num) - Number(b.episode_num))
      ])
    )
  };
}

export function isAdultCategoryName(name: string): boolean {
  return /(?:^|[\s|/\-_([])(xxx|adult|adults|18\+|porn|erotic|nsfw|sex)(?:$|[\s|/\-_)\]])/i.test(
    String(name || '')
  );
}

export function extractYearFromTitle(name: string, releaseDate?: string): string {
  if (releaseDate) {
    const rm = /\b(19\d{2}|20[0-3]\d)\b/.exec(releaseDate);
    if (rm) return rm[1];
  }
  const tm = /\b(19\d{2}|20[0-3]\d)\b/.exec(String(name || ''));
  return tm ? tm[1] : '';
}

export function normalizeTitleMatchKey(name: string): string {
  return normalizeSearchText(name).replace(/[^a-z0-9\u0600-\u06ff]+/g, '');
}

export function buildCatchUpUrlClient(
  playlist: Playlist,
  streamId: number | string,
  startTimestampSec: number,
  durationMinutes: number,
  liveFormat: 'ts' | 'm3u8' = 'ts'
): string {
  if (!playlist || playlist.type !== 'xtream' || !playlist.serverUrl) return '';
  const base = playlist.serverUrl.replace(/\/+$/, '');
  const user = encodeURIComponent(playlist.username || '');
  const pass = encodeURIComponent(playlist.password || '');
  const dur = Math.max(5, Math.min(360, Math.round(durationMinutes || 60)));
  const d = new Date(startTimestampSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const startFormatted = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}:${pad(d.getHours())}-${pad(d.getMinutes())}`;
  return `${base}/timeshift/${user}/${pass}/${dur}/${startFormatted}/${streamId}.${liveFormat === 'm3u8' ? 'm3u8' : 'ts'}`;
}
