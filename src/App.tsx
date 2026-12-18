import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Clock,
  Film,
  Globe,
  Loader2,
  Lock,
  Play,
  ShieldAlert,
  Tv,
  X
} from 'lucide-react';
import {
  AppSettings,
  CatalogData,
  CustomChannelGroup,
  DownloadTask,
  DvrSchedule,
  EpgListing,
  FavoritesMap,
  HistoryEntry,
  LiveStream,
  NavTab,
  PlaybackTarget,
  Playlist,
  PlaylistsState,
  SeriesEpisode,
  SeriesItem,
  VodDetailResponse,
  VodItem,
  buildClientStreamUrl,
  formatDuration,
  getHistoryResumeTime,
  isAdultCategoryName,
  normalizeSearchText,
  normalizeSeriesDetails,
  normalizeSeriesSearch,
  normalizeTitleMatchKey,
  parseDurationSeconds
} from './types/iptv';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { LoginModal } from './components/LoginModal';
import { HomeView } from './components/HomeView';
import { LiveTvView } from './components/LiveTvView';
import { MoviesView } from './components/MoviesView';
import { SeriesView } from './components/SeriesView';
import { DownloadsView } from './components/DownloadsView';
import { FavoritesView } from './components/FavoritesView';
import { HistoryView } from './components/HistoryView';
import { PlaylistsView } from './components/PlaylistsView';
import { SettingsView } from './components/SettingsView';
import { PlayerOverlay } from './components/PlayerOverlay';
import { SyncModal } from './components/SyncModal';
import { MultiViewOverlay } from './components/MultiViewOverlay';

interface ToastItem {
  id: number;
  message: string;
  type: 'info' | 'success' | 'error';
}

const EMPTY_CATALOG: CatalogData = {
  liveCategories: [],
  liveStreams: [],
  vodCategories: [],
  vodStreams: [],
  seriesCategories: [],
  seriesList: []
};

const EMPTY_FAVORITES: FavoritesMap = {
  live: [],
  vod: [],
  series: []
};

export function App() {
  const [booting, setBooting] = useState(true);
  const [proxyPort, setProxyPort] = useState(0);
  const [playlistsState, setPlaylistsState] = useState<PlaylistsState>({ activePlaylistId: null, items: [] });
  const [settings, setSettings] = useState<AppSettings>({
    downloadDir: '',
    maxConcurrentDownloads: 2,
    userAgent: 'VLC/3.0.20 LibVLC/3.0.20',
    liveStreamFormat: 'ts',
    playerEngine: 'auto',
    defaultQuality: 'original',
    ffmpegPath: ''
  });

  const [catalog, setCatalog] = useState<CatalogData>(EMPTY_CATALOG);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [favorites, setFavorites] = useState<FavoritesMap>(EMPTY_FAVORITES);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [downloads, setDownloads] = useState<DownloadTask[]>([]);
  const [dvrSchedules, setDvrSchedules] = useState<DvrSchedule[]>([]);

  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [searchQuery, setSearchQuery] = useState('');
  const [globalSearchMode, setGlobalSearchMode] = useState(false);

  const [showPlaylistModal, setShowPlaylistModal] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState<Playlist | null>(null);
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [showRecentStrip, setShowRecentStrip] = useState(true);

  const [showMultiView, setShowMultiView] = useState(false);
  const [multiViewSeed, setMultiViewSeed] = useState<LiveStream[]>([]);

  const [parentalUnlocked, setParentalUnlocked] = useState(false);
  const [showPinPrompt, setShowPinPrompt] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  const [playbackTarget, setPlaybackTarget] = useState<PlaybackTarget | null>(null);
  const [customGroups, setCustomGroups] = useState<CustomChannelGroup[]>([]);
  const [xmltvMap, setXmltvMap] = useState<Record<string, EpgListing[]>>({});
  const [initialMovie, setInitialMovie] = useState<VodItem | null>(null);
  const [initialSeries, setInitialSeries] = useState<SeriesItem | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const activePlaylistIdRef = useRef<string | null>(null);
  const [initialEpisodeId, setInitialEpisodeId] = useState<string>();
  const [historyPreview, setHistoryPreview] = useState<HistoryEntry | null>(null);

  const notify = useCallback((message: string, type: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      window.iptvAPI.getProxyPort(),
      window.iptvAPI.getPlaylistsState(),
      window.iptvAPI.getSettings(),
      window.iptvAPI.getDownloads(),
      window.iptvAPI.getDvrSchedules()
    ])
      .then(([port, plState, cfg, dlList, dvrList]) => {
        if (!mounted) return;
        setProxyPort(port);
        setPlaylistsState(plState);
        setSettings(cfg);
        setDownloads(dlList);
        setDvrSchedules(dvrList || []);
      })
      .finally(() => {
        if (mounted) setBooting(false);
      });

    const unsubDownloads = window.iptvAPI.onDownloadsUpdate((updated) => {
      setDownloads(updated);
    });
    const unsubFavorites = window.iptvAPI.onFavoritesUpdate((payload) => {
      if (payload.playlistId && payload.playlistId === activePlaylistIdRef.current) {
        setFavorites(payload.favorites);
      }
    });
    const unsubDvr = window.iptvAPI.onDvrUpdate((updated) => {
      setDvrSchedules(updated);
    });
    const unsubCloud = window.iptvAPI.onCloudSynced(async ({ playlistId }) => {
      if (playlistId && playlistId === activePlaylistIdRef.current) {
        const [favs, hist] = await Promise.all([
          window.iptvAPI.getFavorites(playlistId),
          window.iptvAPI.getHistory(playlistId)
        ]);
        setFavorites(favs);
        setHistory(hist);
      }
    });

    return () => {
      mounted = false;
      unsubDownloads();
      unsubFavorites();
      unsubDvr();
      unsubCloud();
    };
  }, []);

  const activePlaylist = useMemo(
    () => playlistsState.items.find((p) => p.id === playlistsState.activePlaylistId) || null,
    [playlistsState]
  );
  activePlaylistIdRef.current = activePlaylist?.id || null;

  const effectiveParentalUnlocked = !settings.parentalEnabled || parentalUnlocked;
  const autoHideAdult =
    settings.autoHideAdultCategories !== undefined ? Boolean(settings.autoHideAdultCategories) : true;

  const hiddenLiveSet = useMemo(
    () => new Set((settings.hiddenCategoryIds?.live || []).map(String)),
    [settings.hiddenCategoryIds?.live]
  );
  const hiddenVodSet = useMemo(
    () => new Set((settings.hiddenCategoryIds?.vod || []).map(String)),
    [settings.hiddenCategoryIds?.vod]
  );
  const hiddenSeriesSet = useMemo(
    () => new Set((settings.hiddenCategoryIds?.series || []).map(String)),
    [settings.hiddenCategoryIds?.series]
  );

  const categoryNameLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of catalog.liveCategories) map.set(`live:${c.category_id}`, c.category_name);
    for (const c of catalog.vodCategories) map.set(`vod:${c.category_id}`, c.category_name);
    for (const c of catalog.seriesCategories) map.set(`series:${c.category_id}`, c.category_name);
    return map;
  }, [catalog.liveCategories, catalog.vodCategories, catalog.seriesCategories]);

  const loadActivePlaylistData = useCallback(
    async (playlistId: string, forceRefresh = false) => {
      setCatalogLoading(true);
      setCatalogError(null);
      try {
        const [cat, favs, hist, groups] = await Promise.all([
          window.iptvAPI.loadCatalog(playlistId, forceRefresh),
          window.iptvAPI.getFavorites(playlistId),
          window.iptvAPI.getHistory(playlistId),
          window.iptvAPI.getCustomGroups(playlistId)
        ]);
        setCatalog(cat || EMPTY_CATALOG);
        setFavorites(favs || EMPTY_FAVORITES);
        setHistory(hist || []);
        setCustomGroups(groups || []);
        window.iptvAPI
          .getXmltvEpg(playlistId, forceRefresh)
          .then((epg) => setXmltvMap(epg || {}))
          .catch(() => {});
        if (forceRefresh) {
          const refreshedState = await window.iptvAPI.getPlaylistsState();
          setPlaylistsState(refreshedState);
          notify('Playlist catalog refreshed', 'success');
        }
      } catch (err) {
        setCatalogError(err instanceof Error ? err.message : 'Failed to load playlist catalog.');
      } finally {
        setCatalogLoading(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    if (!activePlaylist) {
      setCatalog(EMPTY_CATALOG);
      setFavorites(EMPTY_FAVORITES);
      setHistory([]);
      return;
    }
    loadActivePlaylistData(activePlaylist.id, false);
  }, [activePlaylist?.id, loadActivePlaylistData]);

  useEffect(() => {
    if (!activePlaylist) return;
    const unsub = window.iptvAPI.onCatalogRefreshed?.(({ playlistId, catalog: freshCatalog }) => {
      if (activePlaylist.id === playlistId && freshCatalog) {
        setCatalog(freshCatalog);
        notify('Catalog automatically refreshed with newest releases', 'info');
      }
    });
    return () => unsub?.();
  }, [activePlaylist?.id, notify]);

  const favLiveIds = useMemo(() => new Set(favorites.live.map((i) => String(i.stream_id))), [favorites.live]);
  const favVodIds = useMemo(() => new Set(favorites.vod.map((i) => String(i.stream_id))), [favorites.vod]);
  const favSeriesIds = useMemo(() => new Set(favorites.series.map((i) => String(i.series_id))), [favorites.series]);

  const handleSwitchProfile = useCallback(
    async (profileId: string) => {
      const next = await window.iptvAPI.switchProfile(profileId);
      setSettings(next);
      if (next.kidsMode) {
        setParentalUnlocked(false);
      }
      if (activePlaylist) {
        const [favs, hist] = await Promise.all([
          window.iptvAPI.getFavorites(activePlaylist.id),
          window.iptvAPI.getHistory(activePlaylist.id)
        ]);
        setFavorites(favs);
        setHistory(hist);
      }
      const chosen = next.profiles?.find((p) => p.id === profileId);
      notify(`Switched profile to ${chosen?.name || profileId}`, 'success');
    },
    [activePlaylist, notify]
  );

  const handleSaveCustomGroup = useCallback(
    async (group: Partial<CustomChannelGroup>) => {
      if (!activePlaylist) return;
      const next = await window.iptvAPI.saveCustomGroup(activePlaylist.id, group);
      setCustomGroups(next);
    },
    [activePlaylist]
  );

  const handleDeleteCustomGroup = useCallback(
    async (groupId: string) => {
      if (!activePlaylist) return;
      const next = await window.iptvAPI.deleteCustomGroup(activePlaylist.id, groupId);
      setCustomGroups(next);
      notify('Custom channel group deleted', 'info');
    },
    [activePlaylist, notify]
  );

  const handleReorderFavorites = useCallback(
    async (mediaType: 'live' | 'vod' | 'series', orderedList: unknown[]) => {
      if (!activePlaylist) return;
      const next = await window.iptvAPI.reorderFavorites(activePlaylist.id, mediaType, orderedList);
      setFavorites(next);
    },
    [activePlaylist]
  );

  const historyByKey = useMemo(() => new Map(history.map((h) => [h.key, h])), [history]);

  const completedDownloads = useMemo(
    () => downloads.filter((d) => d.status === 'completed'),
    [downloads]
  );

  const findOfflineFile = useCallback(
    (title: string, streamUrl?: string): DownloadTask | undefined => {
      if (streamUrl) {
        const byUrl = completedDownloads.find((t) => t.url === streamUrl);
        if (byUrl) return byUrl;
      }
      const key = normalizeTitleMatchKey(title);
      if (!key) return undefined;
      return completedDownloads.find((t) => normalizeTitleMatchKey(t.title) === key);
    },
    [completedDownloads]
  );

  const activeDownloadsCount = useMemo(
    () => downloads.filter((d) => d.status === 'downloading' || d.status === 'queued').length,
    [downloads]
  );

  const activeRecordings = useMemo(
    () => downloads.filter((d) => d.mediaType === 'recording' && d.status === 'downloading'),
    [downloads]
  );

  const recordPlaybackHistory = useCallback(
    (entry: Omit<HistoryEntry, 'updatedAt'>) => {
      if (!activePlaylist) return;
      window.iptvAPI
        .recordHistory(activePlaylist.id, entry)
        .then(setHistory)
        .catch(() => {});
    },
    [activePlaylist]
  );

  const handlePlayChannel = useCallback(
    (ch: LiveStream, list: LiveStream[] = catalog.liveStreams, idx = 0) => {
      if (!activePlaylist) return;
      const url = buildClientStreamUrl(activePlaylist, 'live', ch, settings.liveStreamFormat);
      const target: PlaybackTarget = {
        key: `live:${ch.stream_id}`,
        title: ch.name,
        subtitle: 'Live TV',
        mediaType: 'live',
        streamUrl: url,
        poster: ch.stream_icon,
        extension: settings.liveStreamFormat,
        rawItem: ch,
        channelList: list,
        channelIndex: idx,
        channelCategories: catalog.liveCategories,
        liveFavoriteIds: Array.from(favLiveIds),
        xmltvMap,
        onSelectChannel: (nextCh) => {
          const nextIdx = list.findIndex((c) => String(c.stream_id) === String(nextCh.stream_id));
          handlePlayChannel(nextCh, list, nextIdx >= 0 ? nextIdx : 0);
        }
      };
      setPlaybackTarget(target);
      recordPlaybackHistory({
        key: target.key,
        mediaType: 'live',
        title: ch.name,
        poster: ch.stream_icon,
        extension: settings.liveStreamFormat,
        streamUrl: url,
        rawItem: ch
      });
    },
    [activePlaylist, catalog.liveStreams, catalog.liveCategories, favLiveIds, xmltvMap, settings.liveStreamFormat, recordPlaybackHistory]
  );

  const handleZapChannel = useCallback(
    (direction: -1 | 1) => {
      if (!playbackTarget?.channelList?.length || playbackTarget.channelIndex === undefined) return;
      const list = playbackTarget.channelList;
      const nextIdx = (playbackTarget.channelIndex + direction + list.length) % list.length;
      handlePlayChannel(list[nextIdx], list, nextIdx);
    },
    [playbackTarget, handlePlayChannel]
  );

  const handlePlayMovie = useCallback(
    (movie: VodItem, detail?: VodDetailResponse | null) => {
      if (!activePlaylist) return;
      const ext = detail?.movie_data?.container_extension || movie.container_extension || 'mp4';
      const url = buildClientStreamUrl(activePlaylist, 'vod', { ...movie, container_extension: ext });
      const key = `vod:${movie.stream_id}`;
      const prev = history.find((h) => h.key === key);
      const target: PlaybackTarget = {
        key,
        title: movie.name,
        subtitle: 'Movie',
        mediaType: 'vod',
        streamUrl: url,
        poster: detail?.info?.movie_image || movie.stream_icon,
        extension: ext,
        durationSec: parseDurationSeconds(detail?.info?.duration_secs, detail?.info?.duration),
        startAtSec: prev?.progressSec && prev.progressSec > 10 && !prev.watched ? prev.progressSec : 0,
        rawItem: movie
      };
      setPlaybackTarget(target);
      recordPlaybackHistory({
        key,
        mediaType: 'vod',
        title: movie.name,
        poster: target.poster,
        extension: ext,
        durationSec: target.durationSec,
        streamUrl: url,
        rawItem: movie,
        progressSec: target.startAtSec
      });
    },
    [activePlaylist, history, recordPlaybackHistory]
  );

  const handleDownloadMovie = useCallback(
    async (movie: VodItem, detail?: VodDetailResponse | null) => {
      if (!activePlaylist) return;
      const ext = detail?.movie_data?.container_extension || movie.container_extension || 'mp4';
      const url = buildClientStreamUrl(activePlaylist, 'vod', { ...movie, container_extension: ext });
      await window.iptvAPI.enqueueDownload({
        title: movie.name,
        url,
        ext,
        mediaType: 'vod',
        poster: detail?.info?.movie_image || movie.stream_icon,
        subFolder: 'Movies'
      });
      notify(`Queued download: ${movie.name}`, 'success');
    },
    [activePlaylist, notify]
  );

  const handlePlayEpisode = useCallback(
    (
      series: SeriesItem,
      seasonKey: string,
      ep: SeriesEpisode,
      orderedQueue?: Array<{ seasonKey: string; ep: SeriesEpisode }>,
      offlineTask?: DownloadTask,
      startAtSec = 0
    ) => {
      if (!activePlaylist) return;
      const ext = ep.container_extension || 'mp4';
      const url = buildClientStreamUrl(activePlaylist, 'series', ep);
      const key = `series:${ep.id}`;
      const epLabel = `S${String(seasonKey).padStart(2, '0')}E${String(ep.episode_num).padStart(2, '0')}`;

      let nextEpisodeTitle: string | undefined;
      let onPlayNextEpisode: (() => void) | undefined;
      if (orderedQueue && orderedQueue.length > 1) {
        const curIdx = orderedQueue.findIndex((item) => String(item.ep.id) === String(ep.id));
        if (curIdx >= 0 && curIdx + 1 < orderedQueue.length) {
          const nextItem = orderedQueue[curIdx + 1];
          const nextLabel = `S${String(nextItem.seasonKey).padStart(2, '0')}E${String(nextItem.ep.episode_num).padStart(2, '0')}`;
          nextEpisodeTitle = `${nextLabel} ${nextItem.ep.title || ''}`.trim();
          onPlayNextEpisode = () => handlePlayEpisode(series, nextItem.seasonKey, nextItem.ep, orderedQueue);
        }
      }

      const target: PlaybackTarget = {
        key,
        title: `${series.name} — ${epLabel}`,
        subtitle: ep.title || `Season ${seasonKey}`,
        mediaType: 'series',
        streamUrl: offlineTask?.filePath || url,
        isLocalFile: Boolean(offlineTask),
        poster: ep.info?.movie_image || series.cover,
        extension: ext,
        durationSec: parseDurationSeconds(ep.info?.duration_secs, ep.info?.duration),
        startAtSec,
        rawItem: { series, seasonKey, ep },
        nextEpisodeTitle,
        onPlayNextEpisode
      };
      setPlaybackTarget(target);
      recordPlaybackHistory({
        key,
        mediaType: 'series',
        watched: true,
        title: target.title,
        subtitle: target.subtitle,
        poster: target.poster,
        extension: ext,
        durationSec: target.durationSec,
        streamUrl: url,
        rawItem: target.rawItem,
        progressSec: target.startAtSec
      });
    },
    [activePlaylist, recordPlaybackHistory]
  );

  const playHistoryEntry = (entry: HistoryEntry, startAtSec: number) => {
    setHistoryPreview(null);
    if (entry.mediaType === 'series') {
      recordPlaybackHistory({ ...entry, watched: true, progressSec: startAtSec });
    }
    setPlaybackTarget({
      key: entry.key,
      title: entry.title,
      subtitle: entry.subtitle,
      mediaType: entry.mediaType,
      streamUrl: entry.streamUrl,
      poster: entry.poster,
      extension: entry.extension,
      startAtSec,
      durationSec: entry.durationSec,
      rawItem: entry.rawItem
    });
  };

  const handleResumeHistoryEntry = (entry: HistoryEntry) => {
    const raw = entry.rawItem as { series?: SeriesItem; ep?: SeriesEpisode } | undefined;
    if (entry.mediaType === 'series' && activePlaylist?.type === 'xtream' && raw?.series?.series_id) {
      setInitialEpisodeId(String(raw.ep?.id ?? entry.key.split(':')[1] ?? ''));
      setInitialSeries(raw.series);
      setActiveTab('series');
    } else if (entry.mediaType === 'live') {
      playHistoryEntry(entry, 0);
    } else {
      setHistoryPreview(entry);
    }
  };

  const handleDownloadEpisode = useCallback(
    async (series: SeriesItem, seasonKey: string, ep: SeriesEpisode) => {
      if (!activePlaylist) return;
      const ext = ep.container_extension || 'mp4';
      const url = buildClientStreamUrl(activePlaylist, 'series', ep);
      const epLabel = `S${String(seasonKey).padStart(2, '0')}E${String(ep.episode_num).padStart(2, '0')}`;
      const title = ep.title ? `${epLabel} - ${ep.title}` : `${series.name} ${epLabel}`;
      await window.iptvAPI.enqueueDownload({
        title,
        url,
        ext,
        mediaType: 'series',
        poster: series.cover,
        subFolder: `Series/${series.name}/Season ${String(seasonKey).padStart(2, '0')}`,
        seriesName: series.name,
        seasonNumber: seasonKey
      });
      notify(`Queued download: ${series.name} ${epLabel}`, 'success');
    },
    [activePlaylist, notify]
  );

  const handleDownloadSeason = useCallback(
    async (series: SeriesItem, seasonKey: string, episodes: SeriesEpisode[]) => {
      if (!activePlaylist || episodes.length === 0) return;
      const batch = episodes.map((ep) => {
        const ext = ep.container_extension || 'mp4';
        const url = buildClientStreamUrl(activePlaylist, 'series', ep);
        const epLabel = `S${String(seasonKey).padStart(2, '0')}E${String(ep.episode_num).padStart(2, '0')}`;
        const title = ep.title ? `${epLabel} - ${ep.title}` : `${series.name} ${epLabel}`;
        return {
          title,
          url,
          ext,
          mediaType: 'series' as const,
          poster: series.cover,
          subFolder: `Series/${series.name}/Season ${String(seasonKey).padStart(2, '0')}`,
          seriesName: series.name,
          seasonNumber: seasonKey
        };
      });
      await window.iptvAPI.enqueueBatch(batch);
      notify(`Queued ${batch.length} episodes from Season ${seasonKey}`, 'success');
    },
    [activePlaylist, notify]
  );

  const handleToggleRecord = useCallback(
    async (title: string, streamUrl: string, poster?: string) => {
      const active = activeRecordings.find((r) => r.url === streamUrl);
      if (active) {
        await window.iptvAPI.stopRecording(active.id);
        notify(`Stopping recording: ${title}`, 'info');
        return;
      }
      try {
        await window.iptvAPI.startRecording({ title, url: streamUrl, poster });
        notify(`Recording started: ${title}`, 'success');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to start recording.', 'error');
      }
    },
    [activeRecordings, notify]
  );

  const handleScheduleDvr = useCallback(
    async (
      channel: LiveStream,
      streamUrl: string,
      programTitle: string,
      startAtMs: number,
      endAtMs: number
    ) => {
      if (!activePlaylist) return;
      const next = await window.iptvAPI.addDvrSchedule({
        playlistId: activePlaylist.id,
        channelId: channel.stream_id,
        channelName: channel.name,
        title: programTitle || channel.name,
        streamUrl,
        poster: channel.stream_icon,
        startAt: startAtMs,
        endAt: endAtMs
      });
      setDvrSchedules(next);
      notify(`DVR timer scheduled: ${programTitle || channel.name}`, 'success');
    },
    [activePlaylist, notify]
  );

  const handlePlayCatchUp = useCallback(
    (channel: LiveStream, catchUpUrl: string, programTitle: string) => {
      if (!activePlaylist) return;
      const target: PlaybackTarget = {
        key: `catchup:${channel.stream_id}:${Date.now()}`,
        title: `${channel.name} — ${programTitle}`,
        subtitle: 'Catch-Up TV Replay',
        mediaType: 'vod',
        streamUrl: catchUpUrl,
        poster: channel.stream_icon,
        extension: settings.liveStreamFormat,
        rawItem: channel
      };
      setPlaybackTarget(target);
      notify(`Playing Catch-Up Replay: ${programTitle}`, 'info');
    },
    [activePlaylist, settings.liveStreamFormat, notify]
  );

  const handleToggleFavorite = useCallback(
    async (mediaType: 'live' | 'vod' | 'series', item: unknown) => {
      if (!activePlaylist) return;
      const res = await window.iptvAPI.toggleFavorite(activePlaylist.id, mediaType, item);
      setFavorites(res.favorites);
    },
    [activePlaylist]
  );

  const handleToggleWatchedMovie = useCallback(
    async (movie: VodItem, detail?: VodDetailResponse | null) => {
      if (!activePlaylist) return;
      const ext = detail?.movie_data?.container_extension || movie.container_extension || 'mp4';
      const url = buildClientStreamUrl(activePlaylist, 'vod', { ...movie, container_extension: ext });
      const next = await window.iptvAPI.toggleWatched(activePlaylist.id, {
        key: `vod:${movie.stream_id}`,
        mediaType: 'vod',
        title: movie.name,
        poster: detail?.info?.movie_image || movie.stream_icon,
        extension: ext,
        durationSec: parseDurationSeconds(detail?.info?.duration_secs, detail?.info?.duration),
        streamUrl: url,
        rawItem: movie
      });
      setHistory(next);
    },
    [activePlaylist]
  );

  const handleToggleWatchedEpisode = useCallback(
    async (series: SeriesItem, seasonKey: string, ep: SeriesEpisode) => {
      if (!activePlaylist) return;
      const ext = ep.container_extension || 'mp4';
      const url = buildClientStreamUrl(activePlaylist, 'series', ep);
      const epLabel = `S${String(seasonKey).padStart(2, '0')}E${String(ep.episode_num).padStart(2, '0')}`;
      const next = await window.iptvAPI.toggleWatched(activePlaylist.id, {
        key: `series:${ep.id}`,
        mediaType: 'series',
        title: `${series.name} — ${epLabel}`,
        subtitle: ep.title || `Season ${seasonKey}`,
        poster: ep.info?.movie_image || series.cover,
        extension: ext,
        durationSec: parseDurationSeconds(ep.info?.duration_secs, ep.info?.duration),
        streamUrl: url,
        rawItem: { series, seasonKey, ep }
      });
      setHistory(next);
    },
    [activePlaylist]
  );

  const handleSaveProgress = useCallback(
    (key: string, progressSec: number, durationSec: number) => {
      if (!activePlaylist) return;
      const existing = history.find((h) => h.key === key);
      if (!existing) {
        if (playbackTarget && playbackTarget.key === key) {
          window.iptvAPI
            .recordHistory(activePlaylist.id, {
              key: playbackTarget.key,
              mediaType: playbackTarget.mediaType,
              title: playbackTarget.title,
              subtitle: playbackTarget.subtitle,
              poster: playbackTarget.poster,
              extension: playbackTarget.extension,
              streamUrl: playbackTarget.streamUrl,
              rawItem: playbackTarget.rawItem,
              progressSec,
              durationSec
            })
            .then(setHistory)
            .catch(() => {});
        }
        return;
      }
      window.iptvAPI
        .recordHistory(activePlaylist.id, {
          ...existing,
          watched: undefined,
          progressSec,
          durationSec
        })
        .then(setHistory)
        .catch(() => {});
    },
    [activePlaylist, history, playbackTarget]
  );

  const handlePlayLocalFile = useCallback((task: DownloadTask) => {
    const ext = task.filePath.split('.').pop()?.toLowerCase() || 'mp4';
    setPlaybackTarget({
      key: `local:${task.id}`,
      title: task.title,
      subtitle: 'Offline Downloaded File',
      mediaType: 'local',
      streamUrl: task.filePath,
      isLocalFile: true,
      extension: ext,
      poster: task.poster
    });
  }, []);

  const handleToggleHideCategory = useCallback(
    async (section: 'live' | 'vod' | 'series', categoryId: string, categoryName: string) => {
      const current = settings.hiddenCategoryIds || { live: [], vod: [], series: [] };
      const list = [...(current[section] || [])].map(String);
      const idx = list.indexOf(String(categoryId));
      const hiding = idx < 0;
      if (hiding) list.push(String(categoryId));
      else list.splice(idx, 1);

      const updated = await window.iptvAPI.saveSettings({
        hiddenCategoryIds: {
          live: [...(current.live || [])],
          vod: [...(current.vod || [])],
          series: [...(current.series || [])],
          [section]: list
        }
      });
      setSettings(updated);
      notify(hiding ? `Hidden category: ${categoryName}` : `Unhidden category: ${categoryName}`, 'info');
    },
    [settings.hiddenCategoryIds, notify]
  );

  const handleToggleParentalLock = useCallback(() => {
    if (!settings.parentalEnabled) return;
    if (parentalUnlocked) {
      setParentalUnlocked(false);
      notify('Parental Lock engaged — hidden categories masked', 'info');
    } else {
      setPinInput('');
      setPinError('');
      setShowPinPrompt(true);
    }
  }, [settings.parentalEnabled, parentalUnlocked, notify]);

  // Listen to Remote Control cast requests from Phone Companion
  useEffect(() => {
    const unsub = window.iptvAPI.onRemoteCommand(async (cmd) => {
      if (cmd.action !== 'playItem' || !activePlaylist || !cmd.item) return;
      if (cmd.mediaType === 'live') {
        handlePlayChannel(cmd.item as LiveStream);
      } else if (cmd.mediaType === 'vod') {
        handlePlayMovie(cmd.item as VodItem);
      } else if (cmd.mediaType === 'series') {
        const series = cmd.item as SeriesItem;
        try {
          const info = normalizeSeriesDetails(await window.iptvAPI.getSeriesInfo(activePlaylist.id, series.series_id));
          const keys = Object.keys(info?.episodes || {}).sort((a, b) => Number(a) - Number(b));
          const queue: Array<{ seasonKey: string; ep: SeriesEpisode }> = [];
          for (const sk of keys) {
            for (const ep of info?.episodes?.[sk] || []) {
              queue.push({ seasonKey: sk, ep });
            }
          }
          if (queue.length > 0) {
            handlePlayEpisode(series, queue[0].seasonKey, queue[0].ep, queue);
          } else {
            notify(`No episodes returned for ${series.name}`, 'error');
          }
        } catch {
          notify(`Could not load series ${series.name}`, 'error');
        }
      }
    });
    return unsub;
  }, [activePlaylist, handlePlayChannel, handlePlayMovie, handlePlayEpisode, notify]);

  // Smart TV D-Pad Spatial Arrow Navigation when browsing desktop catalogs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (playbackTarget || showMultiView || showPlaylistModal || showSyncModal || showPinPrompt) return;
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = activeEl?.tagName?.toUpperCase() || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || activeEl?.isContentEditable) return;

      const focusables = Array.from(
        document.querySelectorAll<HTMLElement>(
          '.workspace button:not(:disabled), .workspace [tabindex="0"], .workspace .channel-card, .workspace .poster-card'
        )
      ).filter((el) => el.offsetParent !== null && el.getBoundingClientRect().width > 0);

      if (focusables.length === 0) return;

      if (!activeEl || !focusables.includes(activeEl)) {
        e.preventDefault();
        focusables[0].focus();
        return;
      }

      const rect = activeEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;

      let best: HTMLElement | null = null;
      let bestScore = Infinity;

      for (const candidate of focusables) {
        if (candidate === activeEl) continue;
        const r = candidate.getBoundingClientRect();
        const tx = r.left + r.width / 2;
        const ty = r.top + r.height / 2;
        const dx = tx - cx;
        const dy = ty - cy;

        let valid = false;
        let primary = 0;
        let secondary = 0;
        if (e.key === 'ArrowRight' && dx > 10) {
          valid = true;
          primary = dx;
          secondary = Math.abs(dy);
        } else if (e.key === 'ArrowLeft' && dx < -10) {
          valid = true;
          primary = -dx;
          secondary = Math.abs(dy);
        } else if (e.key === 'ArrowDown' && dy > 10) {
          valid = true;
          primary = dy;
          secondary = Math.abs(dx);
        } else if (e.key === 'ArrowUp' && dy < -10) {
          valid = true;
          primary = -dy;
          secondary = Math.abs(dx);
        }
        if (!valid) continue;

        const score = primary + secondary * 2.2;
        if (score < bestScore) {
          bestScore = score;
          best = candidate;
        }
      }

      if (best) {
        e.preventDefault();
        best.focus();
        best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playbackTarget, showMultiView, showPlaylistModal, showSyncModal, showPinPrompt]);

  // Global Search results across Live / Movies / Series
  const globalSearchResults = useMemo(() => {
    const q = normalizeSearchText(searchQuery);
    if (!globalSearchMode || !q) return null;

    const restrictedLiveCats = new Set<string>();
    const restrictedVodCats = new Set<string>();
    const restrictedSeriesCats = new Set<string>();

    if (!effectiveParentalUnlocked) {
      for (const c of catalog.liveCategories) {
        const cid = String(c.category_id);
        if (hiddenLiveSet.has(cid) || (autoHideAdult && isAdultCategoryName(c.category_name))) {
          restrictedLiveCats.add(cid);
        }
      }
      for (const c of catalog.vodCategories) {
        const cid = String(c.category_id);
        if (hiddenVodSet.has(cid) || (autoHideAdult && isAdultCategoryName(c.category_name))) {
          restrictedVodCats.add(cid);
        }
      }
      for (const c of catalog.seriesCategories) {
        const cid = String(c.category_id);
        if (hiddenSeriesSet.has(cid) || (autoHideAdult && isAdultCategoryName(c.category_name))) {
          restrictedSeriesCats.add(cid);
        }
      }
    }

    const live = catalog.liveStreams
      .filter((ch) => {
        if (!effectiveParentalUnlocked) {
          if (restrictedLiveCats.has(String(ch.category_id || ''))) return false;
          if (autoHideAdult && isAdultCategoryName(ch.name)) return false;
        }
        return normalizeSearchText(ch.name).includes(q);
      })
      .slice(0, 40);

    const vod = catalog.vodStreams
      .filter((m) => {
        if (!effectiveParentalUnlocked) {
          if (restrictedVodCats.has(String(m.category_id || ''))) return false;
          if (autoHideAdult && isAdultCategoryName(m.name)) return false;
        }
        return normalizeSearchText(m.name).includes(q);
      })
      .slice(0, 40);

    const seriesQuery = normalizeSeriesSearch(searchQuery);
    const series = catalog.seriesList
      .filter((s) => {
        if (!effectiveParentalUnlocked) {
          if (restrictedSeriesCats.has(String(s.category_id || ''))) return false;
          if (autoHideAdult && isAdultCategoryName(s.name)) return false;
        }
        return normalizeSeriesSearch(s.name).includes(seriesQuery);
      })
      .slice(0, 40);

    return { live, vod, series };
  }, [
    globalSearchMode,
    searchQuery,
    effectiveParentalUnlocked,
    autoHideAdult,
    catalog,
    hiddenLiveSet,
    hiddenVodSet,
    hiddenSeriesSet
  ]);

  if (booting) {
    return (
      <div className="app-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <Loader2 size={32} className="spin" color="var(--accent)" />
      </div>
    );
  }

  return (
    <div className="app-shell">
      <TitleBar
        activeTab={activeTab}
        activePlaylist={activePlaylist}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        globalSearchMode={globalSearchMode}
        onToggleGlobalSearch={() => setGlobalSearchMode((v) => !v)}
        parentalEnabled={Boolean(settings.parentalEnabled)}
        parentalUnlocked={effectiveParentalUnlocked}
        onToggleParentalLock={handleToggleParentalLock}
        profiles={settings.profiles || []}
        activeProfileId={settings.activeProfileId || 'default'}
        onSwitchProfile={handleSwitchProfile}
        onManageProfiles={() => {
          setGlobalSearchMode(false);
          setActiveTab('settings');
        }}
        onRefreshCatalog={() => activePlaylist && loadActivePlaylistData(activePlaylist.id, true)}
        isRefreshing={catalogLoading}
        activeDownloadsCount={activeDownloadsCount}
        onOpenDownloads={() => {
          setGlobalSearchMode(false);
          setActiveTab('downloads');
        }}
        onOpenSync={() => {
          if (!activePlaylist) {
            notify('Connect a playlist first to set up Phone & TV Sync', 'info');
            return;
          }
          setShowSyncModal(true);
        }}
        onOpenAddPlaylist={() => {
          setEditingPlaylist(null);
          setShowPlaylistModal(true);
        }}
        disableDrag={Boolean(playbackTarget || showMultiView || showPlaylistModal || showSyncModal || showPinPrompt)}
      />

      {!activePlaylist ? (
        <LoginModal
          playlists={playlistsState.items}
          activePlaylistId={playlistsState.activePlaylistId}
          onSuccess={(nextState) => {
            setPlaylistsState(nextState);
            setActiveTab('home');
            notify('Connected to IPTV playlist!', 'success');
          }}
          onSelectExisting={async (id) => {
            const next = await window.iptvAPI.setActivePlaylist(id);
            setPlaylistsState(next);
          }}
          onDeleteExisting={async (id) => {
            const next = await window.iptvAPI.deletePlaylist(id);
            setPlaylistsState(next);
          }}
        />
      ) : (
        <div className="workspace">
          <Sidebar
            activeTab={activeTab}
            onSelectTab={(tab) => {
              setGlobalSearchMode(false);
              setActiveTab(tab);
            }}
            counts={{
              activeDownloads: activeDownloadsCount,
              favorites: favorites.live.length + favorites.vod.length + favorites.series.length,
              history: history.length
            }}
          />

          <main className="main-content">
            <nav className="library-tabs" aria-label="Main library">
              {([
                ['series', 'Series', Clapperboard, catalog.seriesList.length],
                ['vod', 'Movies', Film, catalog.vodStreams.length],
                ['live', 'Live TV', Tv, catalog.liveStreams.length]
              ] as const).map(([tab, label, Icon, count]) => (
                <button key={tab} type="button" aria-current={activeTab === tab && !globalSearchMode ? 'page' : undefined}
                  onClick={() => {
                    if (activeTab !== tab || globalSearchMode) setSearchQuery('');
                    setGlobalSearchMode(false);
                    setActiveTab(tab);
                  }}>
                  <Icon size={19} aria-hidden />
                  <span>{label}</span>
                  <small>{count.toLocaleString()}</small>
                </button>
              ))}
            </nav>
            {catalogLoading && catalog.liveStreams.length === 0 && catalog.vodStreams.length === 0 ? (
              <div className="empty-state" style={{ flex: 1 }}>
                <Loader2 size={36} className="spin" color="var(--accent)" />
                <div style={{ fontSize: 16, fontWeight: 700 }}>Loading {activePlaylist.name}...</div>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  Fetching Live TV channels, Movies, and Series from your IPTV server.
                </div>
              </div>
            ) : catalogError ? (
              <div className="empty-state" style={{ flex: 1 }}>
                <Tv size={40} color="var(--danger)" />
                <div style={{ fontSize: 16, fontWeight: 700 }}>Could not load playlist</div>
                <div style={{ fontSize: 13, color: '#fda4af', maxWidth: 460 }}>{catalogError}</div>
                <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => loadActivePlaylistData(activePlaylist.id, true)}
                  >
                    Retry Connection
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setEditingPlaylist(activePlaylist);
                      setShowPlaylistModal(true);
                    }}
                  >
                    Edit Credentials
                  </button>
                </div>
              </div>
            ) : globalSearchResults ? (
              <div className="catalog-main">
                <div className="view-header">
                  <div>
                    <div className="view-title">
                      <Globe size={20} color="var(--accent)" />
                      <span>Global Search: "{searchQuery}"</span>
                    </div>
                    <div className="view-subtitle">
                      Found {globalSearchResults.live.length} Live TV • {globalSearchResults.vod.length} Movies •{' '}
                      {globalSearchResults.series.length} Series (Arabic / Latin normalized)
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setGlobalSearchMode(false)}
                  >
                    Exit Global Search
                  </button>
                </div>

                <div className="scroll-area" style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
                  {globalSearchResults.live.length > 0 && (
                    <section>
                      <h3 style={{ margin: '0 0 10px', fontSize: 14, color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Tv size={15} /> Live TV ({globalSearchResults.live.length})
                      </h3>
                      <div className="channel-grid">
                        {globalSearchResults.live.map((ch, idx) => (
                          <div
                            key={`${ch.stream_id}-${idx}`}
                            className="channel-card"
                            tabIndex={0}
                            onClick={() => handlePlayChannel(ch, globalSearchResults.live, idx)}
                          >
                            <div className="channel-logo">
                              {ch.stream_icon ? <img src={ch.stream_icon} alt="" loading="lazy" /> : <Tv size={20} />}
                            </div>
                            <div className="channel-meta">
                              <div className="channel-name">{ch.name}</div>
                              <div className="channel-sub">Live Channel</div>
                            </div>
                            <Play size={14} color="var(--accent)" />
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {globalSearchResults.vod.length > 0 && (
                    <section>
                      <h3 style={{ margin: '0 0 10px', fontSize: 14, color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Film size={15} /> Movies ({globalSearchResults.vod.length})
                      </h3>
                      <div className="poster-grid">
                        {globalSearchResults.vod.map((movie, idx) => (
                          <div
                            key={`${movie.stream_id}-${idx}`}
                            className="poster-card"
                            tabIndex={0}
                            onClick={() => handlePlayMovie(movie)}
                          >
                            <div className="poster-thumb">
                              {movie.stream_icon ? <img src={movie.stream_icon} alt="" loading="lazy" /> : <Film size={28} />}
                            </div>
                            <div className="poster-body">
                              <div className="poster-title">{movie.name}</div>
                              <div className="poster-sub">Play Movie</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {globalSearchResults.series.length > 0 && (
                    <section>
                      <h3 style={{ margin: '0 0 10px', fontSize: 14, color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Clapperboard size={15} /> TV Series ({globalSearchResults.series.length})
                      </h3>
                      <div className="poster-grid">
                        {globalSearchResults.series.map((ser, idx) => (
                          <div
                            key={`${ser.series_id}-${idx}`}
                            className="poster-card"
                            tabIndex={0}
                            onClick={() => {
                              setGlobalSearchMode(false);
                              setActiveTab('series');
                              setSearchQuery(ser.name);
                            }}
                          >
                            <div className="poster-thumb">
                              {ser.cover ? <img src={ser.cover} alt="" loading="lazy" /> : <Clapperboard size={28} />}
                            </div>
                            <div className="poster-body">
                              <div className="poster-title">{ser.name}</div>
                              <div className="poster-sub">Open Series</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {globalSearchResults.live.length === 0 &&
                    globalSearchResults.vod.length === 0 &&
                    globalSearchResults.series.length === 0 && (
                      <div className="empty-state">
                        <Globe size={36} />
                        <div style={{ fontWeight: 600 }}>No results matched "{searchQuery}"</div>
                      </div>
                    )}
                </div>
              </div>
            ) : (
              <>
                {['live', 'vod', 'series'].includes(activeTab) && history.length > 0 && !searchQuery.trim() && (
                  <section className="recent-strip" aria-label="Last Recently Watched">
                    <div className="recent-strip-header">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <Clock size={14} color="var(--accent)" />
                        <span style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: '0.02em' }}>
                          Last Recently Watched
                        </span>
                        {!showRecentStrip && history[0] && (
                          <span
                            className="pill"
                            style={{
                              cursor: 'pointer',
                              maxWidth: 260,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis'
                            }}
                            onClick={() => handleResumeHistoryEntry(history[0])}
                            title={`Resume ${history[0].title}`}
                          >
                            ▶ {history[0].title}
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '4px 10px', fontSize: 11.5 }}
                          onClick={() => setActiveTab('history')}
                        >
                          View All ({history.length})
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 28, height: 28 }}
                          onClick={() => setShowRecentStrip((v) => !v)}
                          title={showRecentStrip ? 'Minimize recently watched' : 'Expand recently watched'}
                        >
                          {showRecentStrip ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        </button>
                      </div>
                    </div>

                    {showRecentStrip && (
                      <div className="recent-cards">
                        {history.slice(0, 8).map((entry) => (
                          <div
                            key={entry.key}
                            className="recent-mini-card"
                            onClick={() => handleResumeHistoryEntry(entry)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleResumeHistoryEntry(entry);
                              }
                            }}
                            title={`Open ${entry.title}`}
                          >
                            <div
                              style={{
                                position: 'relative',
                                width: 40,
                                height: 40,
                                borderRadius: 8,
                                background: 'rgba(255,255,255,0.06)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                overflow: 'hidden',
                                flexShrink: 0
                              }}
                            >
                              <Play size={15} color="var(--accent)" />
                              {entry.poster && (
                                <img
                                  src={entry.poster}
                                  alt=""
                                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
                                  loading="lazy"
                                  onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }}
                                />
                              )}
                            </div>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div
                                style={{
                                  fontSize: 12.5,
                                  fontWeight: 600,
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis'
                                }}
                              >
                                {entry.title}
                              </div>
                              <div
                                style={{
                                  fontSize: 11,
                                  color: 'var(--accent)',
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis'
                                }}
                              >
                                {entry.watched
                                  ? 'Watched'
                                  : entry.progressSec && entry.progressSec > 10
                                  ? `Resume at ${formatDuration(entry.progressSec)}`
                                  : entry.subtitle || entry.mediaType.toUpperCase()}
                              </div>
                            </div>
                            <Play size={14} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {activeTab === 'home' && (
                  <HomeView
                    catalog={catalog}
                    history={history}
                    favorites={favorites}
                    xmltvMap={xmltvMap}
                    hasTmdbKey={Boolean(settings.tmdbApiKey)}
                    onPlayHistory={handleResumeHistoryEntry}
                    onPlayChannel={(ch) => handlePlayChannel(ch)}
                    onSelectMovie={(vod) => {
                      setInitialMovie(vod);
                      setActiveTab('vod');
                    }}
                    onSelectSeries={(ser) => {
                      setInitialSeries(ser);
                      setActiveTab('series');
                    }}
                    onNavigate={setActiveTab}
                    onOpenMultiScreen={() => {
                      setMultiViewSeed(catalog.liveStreams.slice(0, 4));
                      setShowMultiView(true);
                    }}
                    onOpenSync={() => setShowSyncModal(true)}
                  />
                )}

                {activeTab === 'live' && (
                  <LiveTvView
                    playlist={activePlaylist}
                    categories={catalog.liveCategories}
                    streams={catalog.liveStreams}
                    favoriteIds={favLiveIds}
                    searchQuery={searchQuery}
                    liveFormat={settings.liveStreamFormat}
                    activeRecordings={activeRecordings}
                    hiddenCategoryIds={hiddenLiveSet}
                    parentalUnlocked={effectiveParentalUnlocked}
                    autoHideAdultCategories={autoHideAdult}
                    customGroups={customGroups}
                    onSaveCustomGroup={handleSaveCustomGroup}
                    onDeleteCustomGroup={handleDeleteCustomGroup}
                    onToggleHideCategory={(cid, cname) => handleToggleHideCategory('live', cid, cname)}
                    onPlayChannel={handlePlayChannel}
                    onOpenMultiView={(initial) => {
                      setMultiViewSeed(initial);
                      setShowMultiView(true);
                    }}
                    onPlayCatchUp={handlePlayCatchUp}
                    onScheduleDvr={handleScheduleDvr}
                    onToggleFavorite={(ch) => handleToggleFavorite('live', ch)}
                    onToggleRecord={(ch, url) => handleToggleRecord(ch.name, url, ch.stream_icon)}
                  />
                )}

                {activeTab === 'vod' && (
                  <MoviesView
                    playlist={activePlaylist}
                    categories={catalog.vodCategories}
                    movies={catalog.vodStreams}
                    favoriteIds={favVodIds}
                    searchQuery={searchQuery}
                    historyByKey={historyByKey}
                    findOfflineFile={findOfflineFile}
                    hiddenCategoryIds={hiddenVodSet}
                    parentalUnlocked={effectiveParentalUnlocked}
                    autoHideAdultCategories={autoHideAdult}
                    hasTmdbKey={Boolean(settings.tmdbApiKey)}
                    initialMovie={initialMovie}
                    onConsumeInitialMovie={() => setInitialMovie(null)}
                    onToggleHideCategory={(cid, cname) => handleToggleHideCategory('vod', cid, cname)}
                    onPlayMovie={handlePlayMovie}
                    onDownloadMovie={handleDownloadMovie}
                    onToggleFavorite={(m) => handleToggleFavorite('vod', m)}
                    onToggleWatched={handleToggleWatchedMovie}
                    onPlayOffline={handlePlayLocalFile}
                  />
                )}

                {activeTab === 'series' && (
                  <SeriesView
                    playlist={activePlaylist}
                    categories={catalog.seriesCategories}
                    seriesList={catalog.seriesList}
                    favoriteIds={favSeriesIds}
                    searchQuery={searchQuery}
                    historyByKey={historyByKey}
                    findOfflineFile={findOfflineFile}
                    hiddenCategoryIds={hiddenSeriesSet}
                    parentalUnlocked={effectiveParentalUnlocked}
                    autoHideAdultCategories={autoHideAdult}
                    hasTmdbKey={Boolean(settings.tmdbApiKey)}
                    initialSeries={initialSeries}
                    initialEpisodeId={initialEpisodeId}
                    onConsumeInitialSeries={() => {
                      setInitialSeries(null);
                      setInitialEpisodeId(undefined);
                    }}
                    onToggleHideCategory={(cid, cname) => handleToggleHideCategory('series', cid, cname)}
                    onPlayEpisode={handlePlayEpisode}
                    onDownloadEpisode={handleDownloadEpisode}
                    onDownloadSeason={handleDownloadSeason}
                    onToggleFavorite={(s) => handleToggleFavorite('series', s)}
                    onToggleEpisodeWatched={handleToggleWatchedEpisode}
                  />
                )}

                {activeTab === 'downloads' && (
                  <DownloadsView
                    tasks={downloads}
                    dvrSchedules={dvrSchedules}
                    downloadDir={settings.downloadDir}
                    proxyPort={proxyPort}
                    onChangeDownloadDir={async () => {
                      const updated = await window.iptvAPI.pickDownloadDir();
                      if (updated) {
                        setSettings(updated);
                        notify(`Download folder changed to ${updated.downloadDir}`, 'success');
                      }
                    }}
                    onPlayLocalFile={handlePlayLocalFile}
                    onDeleteDvr={async (id) => {
                      const next = await window.iptvAPI.deleteDvrSchedule(id);
                      setDvrSchedules(next);
                      notify('DVR timer updated', 'info');
                    }}
                  />
                )}

                {activeTab === 'favorites' && (
                  <FavoritesView
                    favorites={favorites}
                    onPlayChannel={(ch) => handlePlayChannel(ch)}
                    onPlayMovie={(m) => handlePlayMovie(m)}
                    onDownloadMovie={(m) => handleDownloadMovie(m)}
                    onOpenSeries={(series) => {
                      setInitialSeries(series);
                      setActiveTab('series');
                    }}
                    onRemoveFavorite={handleToggleFavorite}
                    onReorderFavorites={handleReorderFavorites}
                    onOpenSyncModal={() => setShowSyncModal(true)}
                  />
                )}

                {activeTab === 'history' && (
                  <HistoryView
                    history={history}
                    onResume={handleResumeHistoryEntry}
                    onRemoveItem={async (key) => {
                      const next = await window.iptvAPI.removeHistoryItem(activePlaylist.id, key);
                      setHistory(next);
                      notify('Removed from Recently Watched', 'info');
                    }}
                    onClearHistory={async () => {
                      const next = await window.iptvAPI.clearHistory(activePlaylist.id);
                      setHistory(next);
                      notify('Recently Watched list cleared', 'info');
                    }}
                  />
                )}

                {activeTab === 'playlists' && (
                  <PlaylistsView
                    playlists={playlistsState.items}
                    activePlaylistId={playlistsState.activePlaylistId}
                    onAddNew={() => {
                      setEditingPlaylist(null);
                      setShowPlaylistModal(true);
                    }}
                    onEdit={(pl) => {
                      setEditingPlaylist(pl);
                      setShowPlaylistModal(true);
                    }}
                    onSelect={async (id) => {
                      const next = await window.iptvAPI.setActivePlaylist(id);
                      setPlaylistsState(next);
                      setActiveTab('live');
                    }}
                    onRefresh={(id) => loadActivePlaylistData(id, true)}
                    onDelete={async (id) => {
                      const next = await window.iptvAPI.deletePlaylist(id);
                      setPlaylistsState(next);
                      notify('Playlist removed', 'info');
                    }}
                  />
                )}

                {activeTab === 'settings' && (
                  <SettingsView
                    settings={settings}
                    parentalUnlocked={effectiveParentalUnlocked}
                    categoryNames={categoryNameLookup}
                    onRequestParentalUnlock={handleToggleParentalLock}
                    onSettingsUpdated={setSettings}
                    onSwitchProfile={handleSwitchProfile}
                    onSaveSettings={async (partial) => {
                      const updated = await window.iptvAPI.saveSettings(partial);
                      setSettings(updated);
                      notify('Settings saved', 'success');
                    }}
                    onPickDownloadDir={async () => {
                      const updated = await window.iptvAPI.pickDownloadDir();
                      if (updated) {
                        setSettings(updated);
                        notify(`Download folder set to ${updated.downloadDir}`, 'success');
                      }
                    }}
                    onPickFfmpegFile={async () => {
                      const updated = await window.iptvAPI.pickFfmpegFile();
                      if (updated) {
                        setSettings(updated);
                        notify('FFmpeg path updated', 'success');
                      }
                    }}
                  />
                )}
              </>
            )}
          </main>
        </div>
      )}

      {historyPreview && (
        <div className="modal-backdrop" onClick={() => setHistoryPreview(null)}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="history-preview-title" style={{ maxWidth: 480 }} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
            if (event.key === 'Escape') setHistoryPreview(null);
          }}>
            <div style={{ padding: 20 }}>
              <h2 id="history-preview-title">{historyPreview.title}</h2>
              {historyPreview.subtitle && <p>{historyPreview.subtitle}</p>}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
                {getHistoryResumeTime(historyPreview) > 0 && (
                  <button className="btn btn-primary" onClick={() => playHistoryEntry(historyPreview, getHistoryResumeTime(historyPreview))}>
                    Resume at {formatDuration(getHistoryResumeTime(historyPreview))}
                  </button>
                )}
                <button className="btn" onClick={() => playHistoryEntry(historyPreview, 0)}>Play from beginning</button>
                <button autoFocus className="btn" onClick={() => setHistoryPreview(null)}>Cancel</button>
              </div>
            </div>
          </section>
        </div>
      )}

      {showPlaylistModal && (
        <LoginModal
          playlists={playlistsState.items}
          activePlaylistId={playlistsState.activePlaylistId}
          editingPlaylist={editingPlaylist}
          isOverlay
          onClose={() => {
            setShowPlaylistModal(false);
            setEditingPlaylist(null);
          }}
          onSuccess={(nextState) => {
            setPlaylistsState(nextState);
            setShowPlaylistModal(false);
            setEditingPlaylist(null);
            notify('Playlist saved & connected!', 'success');
          }}
          onSelectExisting={async (id) => {
            const next = await window.iptvAPI.setActivePlaylist(id);
            setPlaylistsState(next);
            setShowPlaylistModal(false);
          }}
          onDeleteExisting={async (id) => {
            const next = await window.iptvAPI.deletePlaylist(id);
            setPlaylistsState(next);
          }}
        />
      )}

      {showSyncModal && activePlaylist && (
        <SyncModal
          playlist={activePlaylist}
          syncFolder={settings.syncFolder || ''}
          onClose={() => setShowSyncModal(false)}
          onSyncApplied={() => {
            Promise.all([
              window.iptvAPI.getFavorites(activePlaylist.id),
              window.iptvAPI.getHistory(activePlaylist.id)
            ])
              .then(([favs, hist]) => {
                setFavorites(favs);
                setHistory(hist);
              })
              .catch(() => {});
          }}
          onSyncFolderUpdated={(nextFolder) => {
            setSettings((prev) => ({ ...prev, syncFolder: nextFolder }));
          }}
          onSettingsUpdated={(updated) => setSettings(updated)}
          onNotify={notify}
        />
      )}

      {showMultiView && activePlaylist && (
        <MultiViewOverlay
          playlist={activePlaylist}
          channels={catalog.liveStreams}
          initialChannels={multiViewSeed}
          proxyPort={proxyPort}
          liveFormat={settings.liveStreamFormat}
          defaultEngine={settings.playerEngine}
          onClose={() => setShowMultiView(false)}
        />
      )}

      {showPinPrompt && (
        <div className="modal-backdrop" onClick={() => setShowPinPrompt(false)}>
          <div className="modal-card" style={{ maxWidth: 400 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <ShieldAlert size={18} color="var(--accent)" />
                <span style={{ fontWeight: 700, fontSize: 15 }}>Unlock Parental Controls</span>
              </div>
              <button type="button" className="icon-btn" onClick={() => setShowPinPrompt(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Enter your Parental PIN (default is <strong>0000</strong> unless changed in Settings).
              </div>
              <input
                type="password"
                className="text-input"
                autoFocus
                maxLength={6}
                placeholder="Enter PIN..."
                value={pinInput}
                onChange={(e) => {
                  setPinInput(e.target.value.replace(/\D/g, ''));
                  setPinError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const expected = settings.parentalPin || '0000';
                    if (pinInput.trim() === expected) {
                      setParentalUnlocked(true);
                      setShowPinPrompt(false);
                      notify('Parental Controls unlocked for this session', 'success');
                    } else {
                      setPinError('Incorrect Parental PIN');
                    }
                  }
                }}
              />
              {pinError && <div style={{ color: '#fb7185', fontSize: 12.5 }}>{pinError}</div>}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-sm" onClick={() => setShowPinPrompt(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    const expected = settings.parentalPin || '0000';
                    if (pinInput.trim() === expected) {
                      setParentalUnlocked(true);
                      setShowPinPrompt(false);
                      notify('Parental Controls unlocked for this session', 'success');
                    } else {
                      setPinError('Incorrect Parental PIN');
                    }
                  }}
                >
                  <Lock size={13} />
                  Unlock
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {playbackTarget && (
        <PlayerOverlay
          target={playbackTarget}
          proxyPort={proxyPort}
          defaultEngine={settings.playerEngine}
          defaultQuality={settings.defaultQuality || 'original'}
          activeRecordings={activeRecordings}
          onClose={() => setPlaybackTarget(null)}
          onZapChannel={handleZapChannel}
          onToggleRecord={handleToggleRecord}
          onDownloadCurrent={async (tgt) => {
            await window.iptvAPI.enqueueDownload({
              title: tgt.title,
              url: tgt.streamUrl,
              ext: tgt.extension || 'mp4',
              mediaType: tgt.mediaType === 'series' ? 'series' : 'vod',
              poster: tgt.poster
            });
            notify(`Queued download: ${tgt.title}`, 'success');
          }}
          onSaveProgress={handleSaveProgress}
          onNotify={notify}
        />
      )}

      <div className="toast-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type}`}>
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;
