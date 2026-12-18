const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('iptvAPI', {
  // Window controls
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowMaximizeToggle: () => ipcRenderer.invoke('window:maximizeToggle'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  windowIsMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  onWindowMaximizedChange: (cb) => {
    const handler = (_, isMax) => cb(isMax);
    ipcRenderer.on('window:maximized-changed', handler);
    return () => ipcRenderer.removeListener('window:maximized-changed', handler);
  },

  // Proxy & tools
  getProxyPort: () => ipcRenderer.invoke('proxy:getPort'),
  killTranscode: () => ipcRenderer.invoke('proxy:killTranscode'),
  probeDuration: (url) => ipcRenderer.invoke('media:probeDuration', url),
  probeMediaInfo: (url) => ipcRenderer.invoke('media:probeInfo', url),
  checkStreamHealth: (url) => ipcRenderer.invoke('media:checkHealth', url),
  pickSubtitleFile: () => ipcRenderer.invoke('media:pickSubtitleFile'),
  launchExternalPlayer: (opts) => ipcRenderer.invoke('media:launchExternal', opts),
  getToolStatus: () => ipcRenderer.invoke('tools:status'),

  // Playlists & Auth
  getPlaylistsState: () => ipcRenderer.invoke('playlists:getState'),
  loginXtream: (payload) => ipcRenderer.invoke('playlists:loginXtream', payload),
  addM3uPlaylist: (payload) => ipcRenderer.invoke('playlists:addM3u', payload),
  activateKey: (payload) => ipcRenderer.invoke('playlists:activateKey', payload),
  setActivePlaylist: (id) => ipcRenderer.invoke('playlists:setActive', id),
  deletePlaylist: (id) => ipcRenderer.invoke('playlists:delete', id),
  pickM3uFile: () => ipcRenderer.invoke('playlists:pickM3uFile'),

  // Catalog & Metadata
  loadCatalog: (playlistId, forceRefresh) => ipcRenderer.invoke('catalog:load', playlistId, forceRefresh),
  onCatalogRefreshed: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('catalog:refreshed', handler);
    return () => ipcRenderer.removeListener('catalog:refreshed', handler);
  },
  getVodInfo: (playlistId, vodId) => ipcRenderer.invoke('catalog:vodInfo', playlistId, vodId),
  getSeriesInfo: (playlistId, seriesId) => ipcRenderer.invoke('catalog:seriesInfo', playlistId, seriesId),
  getShortEpg: (playlistId, streamId) => ipcRenderer.invoke('catalog:shortEpg', playlistId, streamId),
  getSimpleEpg: (playlistId, streamId) => ipcRenderer.invoke('catalog:simpleEpg', playlistId, streamId),
  getXmltvEpg: (playlistId, forceRefresh) => ipcRenderer.invoke('catalog:xmltvEpg', playlistId, forceRefresh),

  // Favorites & History
  getFavorites: (playlistId) => ipcRenderer.invoke('favorites:get', playlistId),
  toggleFavorite: (playlistId, mediaType, item) => ipcRenderer.invoke('favorites:toggle', playlistId, mediaType, item),
  onFavoritesUpdate: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('favorites:updated', handler);
    return () => ipcRenderer.removeListener('favorites:updated', handler);
  },
  getHistory: (playlistId) => ipcRenderer.invoke('history:get', playlistId),
  recordHistory: (playlistId, entry) => ipcRenderer.invoke('history:record', playlistId, entry),
  toggleWatched: (playlistId, entryMeta) => ipcRenderer.invoke('history:toggleWatched', playlistId, entryMeta),
  removeHistoryItem: (playlistId, key) => ipcRenderer.invoke('history:removeItem', playlistId, key),
  clearHistory: (playlistId) => ipcRenderer.invoke('history:clear', playlistId),

  // Phone & TV Companion + Sync + Remote
  getCompanionStatus: () => ipcRenderer.invoke('companion:status'),
  setCompanionEnabled: (enabled) => ipcRenderer.invoke('companion:setEnabled', enabled),
  updateCompanionConfig: (opts) => ipcRenderer.invoke('companion:updateConfig', opts),
  exportFavoritesM3u: (playlistId) => ipcRenderer.invoke('sync:exportM3u', playlistId),
  exportSyncFile: (playlistId) => ipcRenderer.invoke('sync:exportJson', playlistId),
  importSyncFile: (playlistId) => ipcRenderer.invoke('sync:importJson', playlistId),
  pickSyncFolder: (playlistId) => ipcRenderer.invoke('sync:pickFolder', playlistId),
  syncNowWithFolder: (playlistId) => ipcRenderer.invoke('sync:now', playlistId),
  syncNowWithCloud: (playlistId) => ipcRenderer.invoke('sync:cloudNow', playlistId),
  sendRemoteStatus: (state) => ipcRenderer.send('remote:status', state),
  saveScreenshot: (opts) => ipcRenderer.invoke('media:saveScreenshot', opts),
  searchOnlineSubtitles: (opts) => ipcRenderer.invoke('subtitles:search', opts),
  downloadOnlineSubtitle: (item) => ipcRenderer.invoke('subtitles:download', item),
  getTmdbDetails: (opts) => ipcRenderer.invoke('tmdb:details', opts),
  reorderFavorites: (playlistId, mediaType, orderedList) => ipcRenderer.invoke('favorites:reorder', playlistId, mediaType, orderedList),
  upsertProfile: (profile) => ipcRenderer.invoke('profiles:upsert', profile),
  deleteProfile: (id) => ipcRenderer.invoke('profiles:delete', id),
  switchProfile: (id) => ipcRenderer.invoke('profiles:switch', id),
  getCustomGroups: (playlistId) => ipcRenderer.invoke('groups:getAll', playlistId),
  saveCustomGroup: (playlistId, group) => ipcRenderer.invoke('groups:save', playlistId, group),
  deleteCustomGroup: (playlistId, groupId) => ipcRenderer.invoke('groups:delete', playlistId, groupId),
  onCloudSynced: (cb) => {
    const handler = (_, data) => cb(data);
    ipcRenderer.on('cloud:synced', handler);
    return () => ipcRenderer.removeListener('cloud:synced', handler);
  },
  onRemoteCommand: (cb) => {
    const handler = (_, cmd) => cb(cmd);
    ipcRenderer.on('remote:command', handler);
    return () => ipcRenderer.removeListener('remote:command', handler);
  },

  // Scheduled DVR
  getDvrSchedules: () => ipcRenderer.invoke('dvr:getAll'),
  addDvrSchedule: (sched) => ipcRenderer.invoke('dvr:add', sched),
  deleteDvrSchedule: (id) => ipcRenderer.invoke('dvr:delete', id),
  onDvrUpdate: (cb) => {
    const handler = (_, list) => cb(list);
    ipcRenderer.on('dvr:updated', handler);
    return () => ipcRenderer.removeListener('dvr:updated', handler);
  },

  // Downloads & Recording
  getDownloads: () => ipcRenderer.invoke('downloads:getAll'),
  enqueueDownload: (item) => ipcRenderer.invoke('downloads:enqueue', item),
  enqueueBatch: (items) => ipcRenderer.invoke('downloads:enqueueBatch', items),
  pauseDownload: (id) => ipcRenderer.invoke('downloads:pause', id),
  resumeDownload: (id) => ipcRenderer.invoke('downloads:resume', id),
  cancelDownload: (id) => ipcRenderer.invoke('downloads:cancel', id),
  removeDownload: (id, deleteFile) => ipcRenderer.invoke('downloads:remove', id, deleteFile),
  clearCompletedDownloads: () => ipcRenderer.invoke('downloads:clearCompleted'),
  startRecording: (opts) => ipcRenderer.invoke('downloads:startRecording', opts),
  stopRecording: (id) => ipcRenderer.invoke('downloads:stopRecording', id),
  showItemInFolder: (filePath) => ipcRenderer.invoke('downloads:showInFolder', filePath),
  openDownloadFolder: () => ipcRenderer.invoke('downloads:openFolder'),
  onDownloadsUpdate: (cb) => {
    const handler = (_, tasks) => cb(tasks);
    ipcRenderer.on('downloads:updated', handler);
    return () => ipcRenderer.removeListener('downloads:updated', handler);
  },

  // Settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (partial) => ipcRenderer.invoke('settings:save', partial),
  pickDownloadDir: () => ipcRenderer.invoke('settings:pickDownloadDir'),
  pickFfmpegFile: () => ipcRenderer.invoke('settings:pickFfmpegFile'),

  // Auto Updater
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  applyUpdate: () => ipcRenderer.invoke('updater:apply')
});
