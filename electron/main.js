const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { createStorage } = require('./storage');
const {
  authenticateXtream,
  activateSubscriptionKey,
  fetchXtreamCatalog,
  fetchVodInfo,
  fetchSeriesInfo,
  fetchShortEpg,
  fetchSimpleEpg,
  fetchXmltvEpg,
  fetchM3uCatalog,
  parseM3U
} = require('./xtream');
const isSmokeTest = process.argv.includes('--smoke-test');
const { createStreamProxy } = require('./streamProxy');
const { createDownloadManager } = require('./downloader');
const {
  getToolStatus,
  probeDuration,
  probeMediaInfo,
  checkStreamHealth,
  launchExternalPlayer
} = require('./ffmpegHelper');
const { createCompanionServer, generateFavoritesM3u } = require('./companionServer');
const { syncPlaylistWithCloud } = require('./cloudSync');
const { fetchTmdbDetails } = require('./tmdb');
const { searchOnlineSubtitles, downloadOnlineSubtitle } = require('./subtitles');
const { getTaskbarIcons } = require('./taskbarIcons');

let mainWindow = null;
let storage = null;
let streamProxy = null;
let downloadManager = null;
let companionServer = null;
let dvrTimer = null;
let autoCloudSyncTimer = null;
const xmltvCacheMap = new Map(); // playlistId -> { fetchedAt, data }

function scheduleAutoCloudSync(playlistId, delayMs = 1800) {
  if (!playlistId || !storage) return;
  const settings = storage.getSettings();
  if (!settings.cloudSyncAuto || !settings.cloudSyncToken) return;
  if (autoCloudSyncTimer) {
    if (delayMs > 5000) return; // Don't constantly reset background progress throttle
    clearTimeout(autoCloudSyncTimer);
  }
  autoCloudSyncTimer = setTimeout(async () => {
    autoCloudSyncTimer = null;
    try {
      const s = storage.getSettings();
      if (!s.cloudSyncAuto || !s.cloudSyncToken) return;
      const res = await syncPlaylistWithCloud(storage, playlistId);
      storage.syncWithFolder(playlistId, { pullOnly: false });
      mainWindow?.webContents?.send('cloud:synced', { playlistId, gistId: res.gistId });
    } catch {
      // Background auto-sync failures stay silent so playback is uninterrupted
    }
  }, delayMs);
}

function resolveDefaultDownloadDir() {
  const dDownloads = 'D:\\Downloads';
  if (process.platform === 'win32' && fs.existsSync(dDownloads)) {
    return path.join(dDownloads, 'IPTV-Downloads');
  }
  return path.join(app.getPath('downloads'), 'IPTV-Downloads');
}

function migrateLegacyUserData() {
  const activeDir = app.getPath('userData');
  const legacyDirs = [
    path.join(app.getPath('appData'), 'StreamVault IPTV Player'),
    path.join(app.getPath('appData'), 'streamvault-iptv-player')
  ];

  for (const legacyDir of legacyDirs) {
    if (path.resolve(legacyDir).toLowerCase() === path.resolve(activeDir).toLowerCase()) continue;
    if (!fs.existsSync(legacyDir)) continue;

    fs.mkdirSync(activeDir, { recursive: true });
    fs.cpSync(legacyDir, activeDir, { recursive: true, force: false, errorOnExist: false });
    break;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    frame: false,
    backgroundColor: '#090b10',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  });

  mainWindow.once('ready-to-show', () => {
    if (!isSmokeTest) {
      mainWindow.show();
    }
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', false);
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    const hotPatchHtml = path.join(app.getPath('userData'), 'hot-update', 'dist', 'index.html');
    if (fs.existsSync(hotPatchHtml)) {
      mainWindow.loadFile(hotPatchHtml);
    } else {
      mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
    }
  }
}

function getPlaylistById(playlistId) {
  const state = storage.getPlaylistsState();
  const id = playlistId || state.activePlaylistId;
  const playlist = state.items.find((p) => p.id === id);
  if (!playlist) {
    throw new Error('Playlist not found.');
  }
  return playlist;
}

function registerIpcHandlers() {
  // Window controls
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:maximizeToggle', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return mainWindow.isMaximized();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:isMaximized', () => Boolean(mainWindow?.isMaximized()));

  // Proxy & Media tools
  ipcMain.handle('proxy:getPort', () => streamProxy.getPort());
  ipcMain.handle('proxy:killTranscode', () => {
    streamProxy.killActiveTranscode();
    return true;
  });
  ipcMain.handle('tools:status', () => getToolStatus(storage.getSettings().ffmpegPath));
  ipcMain.handle('media:probeDuration', async (_, url) => {
    const settings = storage.getSettings();
    const tools = getToolStatus(settings.ffmpegPath);
    return probeDuration(tools.ffprobePath, url, settings.userAgent);
  });
  ipcMain.handle('media:probeInfo', async (_, url) => {
    const settings = storage.getSettings();
    const tools = getToolStatus(settings.ffmpegPath);
    return probeMediaInfo(tools.ffprobePath, url, settings.userAgent);
  });
  ipcMain.handle('media:checkHealth', async (_, url) => {
    const settings = storage.getSettings();
    return checkStreamHealth(url, settings.userAgent);
  });
  ipcMain.handle('media:pickSubtitleFile', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Subtitle File (.srt / .vtt / .ass)',
      filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt', 'ass', 'ssa'] }],
      properties: ['openFile']
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  });
  ipcMain.handle('media:launchExternal', async (_, { playerType, streamUrl, title }) => {
    const settings = storage.getSettings();
    return launchExternalPlayer(playerType, streamUrl, title, settings.userAgent, settings.ffmpegPath);
  });

  ipcMain.handle('media:saveScreenshot', async (_, { dataUrl, streamUrl, currentTime, title }) => {
    const nodeFs = require('fs');
    const nodePath = require('path');
    const { spawn: spawnProc } = require('child_process');
    const { getToolStatus } = require('./ffmpegHelper');
    const settings = storage.getSettings();
    const shotsDir = nodePath.join(settings.downloadDir, 'Screenshots');
    if (!nodeFs.existsSync(shotsDir)) nodeFs.mkdirSync(shotsDir, { recursive: true });
    const safeName = String(title || 'snapshot')
      .replace(/[^a-zA-Z0-9\u0600-\u06ff._ -]+/g, '_')
      .trim()
      .slice(0, 60) || 'snapshot';
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
    if (dataUrl && typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
      const m = /^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/.exec(dataUrl);
      if (m) {
        const ext = m[1] === 'jpeg' ? 'jpg' : 'png';
        const filePath = nodePath.join(shotsDir, `${safeName}_${stamp}.${ext}`);
        nodeFs.writeFileSync(filePath, Buffer.from(m[2], 'base64'));
        return { filePath };
      }
    }
    if (!streamUrl) throw new Error('No screenshot source provided');
    const tools = getToolStatus(settings.ffmpegPath);
    if (!tools.ffmpegAvailable) throw new Error('FFmpeg not found for stream screenshot');
    const outPath = nodePath.join(shotsDir, `${safeName}_${stamp}.jpg`);
    await new Promise((resolve, reject) => {
      const args = [];
      if (Number(currentTime) > 0 && /^https?:/i.test(streamUrl)) {
        args.push('-ss', String(Math.floor(Number(currentTime))));
      }
      if (/^https?:/i.test(streamUrl) && settings.userAgent) {
        args.push('-user_agent', settings.userAgent);
      }
      args.push('-i', streamUrl, '-vframes', '1', '-q:v', '2', '-y', outPath);
      const proc = spawnProc(tools.ffmpegPath, args, { windowsHide: true });
      proc.on('error', reject);
      proc.on('close', (code) => {
        if (code === 0 && nodeFs.existsSync(outPath)) resolve();
        else reject(new Error(`FFmpeg snapshot failed (${code})`));
      });
    });
    return { filePath: outPath };
  });

  ipcMain.handle('tmdb:details', async (_, { mediaType, title, year }) => {
    const settings = storage.getSettings();
    return fetchTmdbDetails(settings.tmdbApiKey, mediaType, title, year);
  });

  ipcMain.handle('subtitles:search', async (_, { title, lang }) => {
    const settings = storage.getSettings();
    return searchOnlineSubtitles({ title, lang, apiKey: settings.openSubtitlesApiKey });
  });

  ipcMain.handle('subtitles:download', async (_, item) => {
    const settings = storage.getSettings();
    return downloadOnlineSubtitle({
      item,
      downloadDir: settings.downloadDir,
      apiKey: settings.openSubtitlesApiKey
    });
  });

  // Playlists
  ipcMain.handle('playlists:getState', () => storage.getPlaylistsState());

  ipcMain.handle('playlists:loginXtream', async (_, payload) => {
    const { id, name, serverUrl, username, password } = payload;
    const settings = storage.getSettings();
    const trimmedName = String(name || '').trim();
    const trimmedUser = String(username || '').trim();
    const trimmedPass = String(password || '');

    if (!trimmedName) throw new Error('Playlist Name is required.');
    if (!trimmedUser) throw new Error('Username is required.');
    if (!trimmedPass) throw new Error('Password is required.');

    const auth = await authenticateXtream(
      { serverUrl, username: trimmedUser, password: trimmedPass },
      settings.userAgent
    );

    const playlist = {
      id: id || `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      type: 'xtream',
      serverUrl: auth.normalizedUrl,
      username: trimmedUser,
      password: trimmedPass,
      accountInfo: {
        userInfo: auth.userInfo,
        serverInfo: auth.serverInfo
      },
      createdAt: payload.createdAt || Date.now(),
      lastUsedAt: Date.now()
    };

    if (id) {
      storage.clearPlaylistCache(id);
    }
    return storage.upsertPlaylist(playlist);
  });

  ipcMain.handle('playlists:addM3u', async (_, payload) => {
    const { id, name, m3uUrl, localFilePath } = payload;
    const settings = storage.getSettings();
    const trimmedName = String(name || '').trim();
    if (!trimmedName) throw new Error('Playlist Name is required.');

    let catalog;
    let sourceLabel = '';
    if (localFilePath) {
      if (!fs.existsSync(localFilePath)) throw new Error('Selected M3U file does not exist.');
      const raw = fs.readFileSync(localFilePath, 'utf8');
      catalog = parseM3U(raw);
      sourceLabel = localFilePath;
    } else if (m3uUrl) {
      let cleanUrl = String(m3uUrl).trim();
      if (!/^https?:\/\//i.test(cleanUrl)) {
        cleanUrl = `http://${cleanUrl}`;
      }
      new URL(cleanUrl);
      catalog = await fetchM3uCatalog(cleanUrl, settings.userAgent);
      sourceLabel = cleanUrl;
    } else {
      throw new Error('Provide an M3U URL or select a local M3U file.');
    }

    const playlist = {
      id: id || `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      type: 'm3u',
      m3uUrl: localFilePath ? '' : sourceLabel,
      localFilePath: localFilePath || '',
      accountInfo: catalog.accountInfo,
      createdAt: payload.createdAt || Date.now(),
      lastUsedAt: Date.now()
    };

    storage.savePlaylistCache(playlist.id, catalog);
    return storage.upsertPlaylist(playlist);
  });

  ipcMain.handle('playlists:activateKey', async (_, payload) => {
    const settings = storage.getSettings();
    const activated = await activateSubscriptionKey(
      {
        serverUrl: payload.serverUrl,
        activationKey: payload.activationKey,
        desiredUsername: payload.desiredUsername
      },
      settings.userAgent
    );

    const playlist = {
      id: payload.id || `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: String(payload.name || '').trim() || activated.serverName || 'Anubis Player Server',
      type: 'xtream',
      serverUrl: activated.normalizedUrl,
      username: activated.username,
      password: activated.password,
      accountInfo: {
        userInfo: activated.userInfo,
        serverInfo: activated.serverInfo
      },
      createdAt: payload.createdAt || Date.now(),
      lastUsedAt: Date.now()
    };

    if (payload.id) {
      storage.clearPlaylistCache(payload.id);
    }
    return storage.upsertPlaylist(playlist);
  });

  ipcMain.handle('playlists:setActive', (_, id) => storage.setActivePlaylist(id));
  ipcMain.handle('playlists:delete', (_, id) => storage.deletePlaylist(id));
  ipcMain.handle('playlists:pickM3uFile', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select M3U / M3U8 Playlist File',
      filters: [{ name: 'Playlists', extensions: ['m3u', 'm3u8'] }],
      properties: ['openFile']
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  });

  // Catalog
  ipcMain.handle('catalog:load', async (event, playlistId, forceRefresh = false) => {
    const playlist = getPlaylistById(playlistId);
    const cached = storage.getPlaylistCache(playlist.id);
    const cacheAgeMs = cached?.cachedAt ? (Date.now() - cached.cachedAt) : Infinity;

    if (!forceRefresh && cached && cacheAgeMs < 30 * 60 * 1000) {
      return cached;
    }

    // If cache exists but is older than 30 minutes, return it immediately to keep UI fast,
    // and launch background refresh to update the catalog without blocking the user.
    if (!forceRefresh && cached) {
      setImmediate(async () => {
        try {
          const settings = storage.getSettings();
          const freshCatalog = playlist.type === 'm3u'
            ? (playlist.localFilePath && fs.existsSync(playlist.localFilePath)
                ? parseM3U(fs.readFileSync(playlist.localFilePath, 'utf8'))
                : await fetchM3uCatalog(playlist.m3uUrl, settings.userAgent))
            : await fetchXtreamCatalog(playlist, settings.userAgent);

          storage.savePlaylistCache(playlist.id, freshCatalog);
          if (playlist.type !== 'm3u') {
            storage.upsertPlaylist({
              ...playlist,
              accountInfo: freshCatalog.accountInfo,
              lastUsedAt: Date.now()
            });
          }
          const win = BrowserWindow.fromWebContents(event.sender);
          if (win && !win.isDestroyed()) {
            win.webContents.send('catalog:refreshed', { playlistId, catalog: freshCatalog });
          }
        } catch (err) {
          console.warn('[catalog:background-refresh] Stale refresh error:', err?.message || err);
        }
      });
      return cached;
    }

    const settings = storage.getSettings();
    let catalog;
    if (playlist.type === 'm3u') {
      if (playlist.localFilePath && fs.existsSync(playlist.localFilePath)) {
        catalog = parseM3U(fs.readFileSync(playlist.localFilePath, 'utf8'));
      } else {
        catalog = await fetchM3uCatalog(playlist.m3uUrl, settings.userAgent);
      }
    } else {
      catalog = await fetchXtreamCatalog(playlist, settings.userAgent);
      // Persist refreshed accountInfo on playlist record
      storage.upsertPlaylist({
        ...playlist,
        accountInfo: catalog.accountInfo,
        lastUsedAt: Date.now()
      });
    }

    storage.savePlaylistCache(playlist.id, catalog);
    return catalog;
  });

  ipcMain.handle('catalog:vodInfo', async (_, playlistId, vodId) => {
    const playlist = getPlaylistById(playlistId);
    if (playlist.type !== 'xtream') return null;
    return fetchVodInfo(playlist, vodId, storage.getSettings().userAgent);
  });

  ipcMain.handle('catalog:seriesInfo', async (_, playlistId, seriesId) => {
    const playlist = getPlaylistById(playlistId);
    if (playlist.type !== 'xtream') return null;
    return fetchSeriesInfo(playlist, seriesId, storage.getSettings().userAgent);
  });

  ipcMain.handle('catalog:shortEpg', async (_, playlistId, streamId) => {
    const playlist = getPlaylistById(playlistId);
    if (playlist.type !== 'xtream') return [];
    try {
      return await fetchShortEpg(playlist, streamId, storage.getSettings().userAgent);
    } catch {
      return [];
    }
  });

  ipcMain.handle('catalog:simpleEpg', async (_, playlistId, streamId) => {
    const playlist = getPlaylistById(playlistId);
    if (playlist.type !== 'xtream') return [];
    try {
      return await fetchSimpleEpg(playlist, streamId, storage.getSettings().userAgent);
    } catch {
      return [];
    }
  });

  ipcMain.handle('catalog:xmltvEpg', async (_, playlistId, forceRefresh = false) => {
    const playlist = getPlaylistById(playlistId);
    if (playlist.type !== 'xtream') return {};
    const cached = xmltvCacheMap.get(playlist.id);
    if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 30 * 60 * 1000) {
      return cached.data;
    }
    try {
      const data = await fetchXmltvEpg(playlist, storage.getSettings().userAgent);
      xmltvCacheMap.set(playlist.id, { fetchedAt: Date.now(), data });
      return data;
    } catch {
      return cached?.data || {};
    }
  });

  // Favorites & History
  ipcMain.handle('favorites:get', (_, playlistId) => {
    storage.syncWithFolder(playlistId, { pullOnly: false });
    return storage.getFavorites(playlistId);
  });
  ipcMain.handle('favorites:toggle', (_, playlistId, mediaType, item) => {
    const res = storage.toggleFavorite(playlistId, mediaType, item);
    storage.syncWithFolder(playlistId, { pullOnly: false });
    scheduleAutoCloudSync(playlistId, 1800);
    return res;
  });
  ipcMain.handle('favorites:reorder', (_, playlistId, mediaType, orderedList) => {
    const res = storage.reorderFavorites(playlistId, mediaType, orderedList);
    storage.syncWithFolder(playlistId, { pullOnly: false });
    scheduleAutoCloudSync(playlistId, 1800);
    return res;
  });
  ipcMain.handle('profiles:upsert', (_, profile) => storage.upsertProfile(profile));
  ipcMain.handle('profiles:delete', (_, id) => storage.deleteProfile(id));
  ipcMain.handle('profiles:switch', (_, id) => {
    const settings = storage.getSettings();
    const profiles = Array.isArray(settings.profiles) ? settings.profiles : [];
    const target = profiles.find((p) => p.id === id);
    if (!target) return settings;
    return storage.saveSettings({
      activeProfileId: id,
      kidsMode: Boolean(target.isKids)
    });
  });
  ipcMain.handle('groups:getAll', (_, playlistId) => storage.getCustomGroups(playlistId));
  ipcMain.handle('groups:save', (_, playlistId, group) => storage.saveCustomGroup(playlistId, group));
  ipcMain.handle('groups:delete', (_, playlistId, groupId) => storage.deleteCustomGroup(playlistId, groupId));
  ipcMain.handle('history:get', (_, playlistId) => storage.getHistory(playlistId));
  ipcMain.handle('history:record', (_, playlistId, entry) => {
    const next = storage.recordHistory(playlistId, entry);
    storage.syncWithFolder(playlistId, { pullOnly: false });
    return next;
  });
  ipcMain.handle('history:toggleWatched', (_, playlistId, entryMeta) => {
    const next = storage.toggleWatched(playlistId, entryMeta);
    storage.syncWithFolder(playlistId, { pullOnly: false });
    return next;
  });
  ipcMain.handle('history:removeItem', (_, playlistId, key) => {
    const res = storage.removeHistoryItem(playlistId, key);
    scheduleAutoCloudSync(playlistId, 1800);
    return res;
  });
  ipcMain.handle('history:clear', (_, playlistId) => {
    const res = storage.clearHistory(playlistId);
    scheduleAutoCloudSync(playlistId, 1800);
    return res;
  });

  // Phone & TV Companion + Sync
  ipcMain.handle('companion:status', () => companionServer.getStatus());
  ipcMain.handle('companion:setEnabled', async (_, enabled) => {
    storage.saveSettings({ companionEnabled: Boolean(enabled) });
    if (enabled) {
      return companionServer.start();
    }
    return companionServer.stop();
  });
  ipcMain.handle('companion:updateConfig', (_, opts = {}) => {
    const partial = {};
    if (typeof opts.requirePin === 'boolean') {
      partial.companionRequirePin = opts.requirePin;
    }
    if (opts.regeneratePin) {
      partial.companionPin = String(Math.floor(1000 + Math.random() * 9000));
    }
    storage.saveSettings(partial);
    return companionServer.getStatus();
  });
  ipcMain.handle('sync:exportM3u', async (_, playlistId) => {
    const playlist = getPlaylistById(playlistId);
    const favs = storage.getFavorites(playlist.id);
    const m3u = generateFavoritesM3u(playlist, favs, storage.getSettings().liveStreamFormat);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Favorites Playlist (M3U)',
      defaultPath: `${playlist.name.replace(/[<>:"/\\|?*]/g, '_')}-favorites.m3u`,
      filters: [{ name: 'M3U Playlist', extensions: ['m3u', 'm3u8'] }]
    });
    if (result.canceled || !result.filePath) return null;
    fs.writeFileSync(result.filePath, m3u, 'utf8');
    return {
      filePath: result.filePath,
      count: (favs.live?.length || 0) + (favs.vod?.length || 0)
    };
  });
  ipcMain.handle('sync:exportJson', async (_, playlistId) => {
    const payload = storage.exportSyncData(playlistId);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Favorites & Recently Watched Sync File',
      defaultPath: 'streamvault-sync.json',
      filters: [{ name: 'JSON Sync File', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePath) return null;
    fs.writeFileSync(result.filePath, JSON.stringify(payload, null, 2), 'utf8');
    return { filePath: result.filePath };
  });
  ipcMain.handle('sync:importJson', async (_, playlistId) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Favorites & Recently Watched Sync File',
      filters: [{ name: 'JSON Sync File', extensions: ['json'] }],
      properties: ['openFile']
    });
    if (result.canceled || !result.filePaths.length) return null;
    const raw = JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8'));
    return storage.applyImportedSyncData(playlistId, raw);
  });
  ipcMain.handle('sync:pickFolder', async (_, playlistId) => {
    const current = storage.getSettings().syncFolder;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose Shared Cloud Sync Folder (OneDrive / Google Drive / Dropbox)',
      defaultPath: current && fs.existsSync(current) ? current : undefined,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths.length) return null;
    const next = storage.saveSettings({ syncFolder: result.filePaths[0] });
    if (playlistId) storage.syncWithFolder(playlistId, { pullOnly: false });
    return next;
  });
  ipcMain.handle('sync:now', (_, playlistId) => storage.syncWithFolder(playlistId, { pullOnly: false }));
  ipcMain.handle('sync:cloudNow', async (_, playlistId) => {
    const res = await syncPlaylistWithCloud(storage, playlistId);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('favorites:updated', { playlistId, favorites: res.favorites });
    }
    return res;
  });

  // Scheduled DVR
  ipcMain.handle('dvr:getAll', () => storage.getDvrSchedules());
  ipcMain.handle('dvr:add', (_, sched) => storage.addDvrSchedule(sched));
  ipcMain.handle('dvr:delete', (_, id) => {
    const existing = storage.getDvrSchedules().find((s) => s.id === id);
    if (existing?.status === 'recording' && existing.taskId) {
      downloadManager?.stopRecording(existing.taskId);
    }
    return storage.deleteDvrSchedule(id);
  });

  ipcMain.on('remote:status', (_, state) => {
    companionServer?.setPcPlaybackState(state);
    if (process.platform === 'win32' && mainWindow && !mainWindow.isDestroyed()) {
      try {
        if (state && state.active) {
          const icons = getTaskbarIcons();
          mainWindow.setThumbarButtons([
            {
              tooltip: state.type === 'live' ? 'Previous Channel' : 'Rewind 15s',
              icon: icons.prev,
              click: () => mainWindow?.webContents?.send('remote:command', {
                action: state.type === 'live' ? 'zap' : 'seek',
                delta: state.type === 'live' ? -1 : -15
              })
            },
            {
              tooltip: state.paused ? 'Play' : 'Pause',
              icon: state.paused ? icons.play : icons.pause,
              click: () => mainWindow?.webContents?.send('remote:command', { action: 'togglePlay' })
            },
            {
              tooltip: state.type === 'live' ? 'Next Channel' : 'Forward 15s',
              icon: icons.next,
              click: () => mainWindow?.webContents?.send('remote:command', {
                action: state.type === 'live' ? 'zap' : 'seek',
                delta: state.type === 'live' ? 1 : 15
              })
            }
          ]);
        } else {
          mainWindow.setThumbarButtons([]);
        }
      } catch {
        // Ignore taskbar thumbar errors
      }
    }
  });

  // Downloads & Recording
  ipcMain.handle('downloads:getAll', () => downloadManager.getAll());
  ipcMain.handle('downloads:enqueue', (_, item) => downloadManager.enqueueDownload(item));
  ipcMain.handle('downloads:enqueueBatch', (_, items) => downloadManager.enqueueBatch(items));
  ipcMain.handle('downloads:pause', (_, id) => downloadManager.pauseDownload(id));
  ipcMain.handle('downloads:resume', (_, id) => downloadManager.resumeDownload(id));
  ipcMain.handle('downloads:cancel', (_, id) => downloadManager.cancelDownload(id));
  ipcMain.handle('downloads:remove', (_, id, deleteFile) => downloadManager.removeDownload(id, deleteFile));
  ipcMain.handle('downloads:clearCompleted', () => downloadManager.clearCompleted());
  ipcMain.handle('downloads:startRecording', (_, opts) => downloadManager.startRecording(opts));
  ipcMain.handle('downloads:stopRecording', (_, id) => downloadManager.stopRecording(id));
  ipcMain.handle('downloads:showInFolder', (_, filePath) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  });
  ipcMain.handle('downloads:openFolder', () => {
    const dir = storage.getSettings().downloadDir;
    storage.ensureDir(dir);
    shell.openPath(dir);
  });

  // Settings
  ipcMain.handle('settings:get', () => storage.getSettings());
  ipcMain.handle('settings:save', (_, partial) => storage.saveSettings(partial));
  ipcMain.handle('settings:pickDownloadDir', async () => {
    const current = storage.getSettings().downloadDir;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose Download Folder',
      defaultPath: fs.existsSync(current) ? current : undefined,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths.length) return null;
    const chosen = result.filePaths[0];
    return storage.saveSettings({ downloadDir: chosen });
  });
  ipcMain.handle('settings:pickFfmpegFile', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Locate FFmpeg Executable',
      filters: [{ name: 'Executable', extensions: ['exe'] }, { name: 'All Files', extensions: ['*'] }],
      properties: ['openFile']
    });
    if (result.canceled || !result.filePaths.length) return null;
    return storage.saveSettings({ ffmpegPath: result.filePaths[0] });
  });

  // Auto Updater
  ipcMain.handle('updater:check', async () => {
    try {
      const sourceDist = path.join('D:\\Projects\\iptv-player', 'dist', 'index.html');
      const sourceAsar = path.join('D:\\Projects\\iptv-player', 'release', 'win-unpacked', 'resources', 'app.asar');
      const currentAsar = path.join(process.resourcesPath || '', 'app.asar');

      let hasUpdate = false;
      let updateInfo = 'Your Anubis Player application is up to date.';

      if (fs.existsSync(sourceAsar)) {
        const srcStat = fs.statSync(sourceAsar);
        const curStat = fs.existsSync(currentAsar) ? fs.statSync(currentAsar) : { mtimeMs: 0 };
        if (srcStat.mtimeMs > curStat.mtimeMs + 5000) {
          hasUpdate = true;
          updateInfo = 'New Anubis Player build available from source!';
        }
      } else if (fs.existsSync(sourceDist)) {
        hasUpdate = true;
        updateInfo = 'New UI update available!';
      }

      return {
        hasUpdate,
        currentVersion: app.getVersion(),
        latestVersion: app.getVersion(),
        message: updateInfo
      };
    } catch (err) {
      return { hasUpdate: false, currentVersion: app.getVersion(), latestVersion: app.getVersion(), message: err?.message || 'Check failed' };
    }
  });

  ipcMain.handle('updater:apply', async () => {
    try {
      const sourceDistDir = path.join('D:\\Projects\\iptv-player', 'dist');
      const hotUpdateDir = path.join(app.getPath('userData'), 'hot-update', 'dist');

      if (fs.existsSync(sourceDistDir)) {
        if (!fs.existsSync(hotUpdateDir)) {
          fs.mkdirSync(hotUpdateDir, { recursive: true });
        }
        fs.cpSync(sourceDistDir, hotUpdateDir, { recursive: true, force: true });
      }

      // Also try replacing app.asar if writable
      const sourceAsar = path.join('D:\\Projects\\iptv-player', 'release', 'win-unpacked', 'resources', 'app.asar');
      const currentAsar = path.join(process.resourcesPath || '', 'app.asar');
      if (fs.existsSync(sourceAsar) && currentAsar.toLowerCase() !== sourceAsar.toLowerCase()) {
        try {
          fs.copyFileSync(sourceAsar, currentAsar);
        } catch {
          // Hot update via userData takes effect immediately
        }
      }

      // Reload window to immediately render updated bundle
      if (mainWindow && !mainWindow.isDestroyed()) {
        const hotPatchHtml = path.join(hotUpdateDir, 'index.html');
        if (fs.existsSync(hotPatchHtml)) {
          mainWindow.loadFile(hotPatchHtml);
        } else {
          mainWindow.reload();
        }
      }

      return { success: true, message: 'Anubis Player updated and refreshed successfully!' };
    } catch (err) {
      return { success: false, message: err?.message || 'Update failed' };
    }
  });
}

app.whenReady().then(async () => {
  migrateLegacyUserData();
  storage = createStorage(path.join(app.getPath('userData'), 'streamvault-data'), resolveDefaultDownloadDir());
  streamProxy = createStreamProxy({ getSettings: () => storage.getSettings() });
  await streamProxy.start();

  downloadManager = createDownloadManager({
    storage,
    onUpdate: (tasks) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('downloads:updated', tasks);
      }
    }
  });

  companionServer = createCompanionServer({
    storage,
    getProxyPort: () => streamProxy.getPort(),
    onFavoritesChanged: (playlistId, favorites) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('favorites:updated', { playlistId, favorites });
      }
    },
    onRemoteCommand: (cmd) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('remote:command', cmd);
      }
    }
  });
  if (storage.getSettings().companionEnabled && !isSmokeTest) {
    companionServer.start().catch(() => {});
  }

  const runDvrTick = () => {
    if (!storage || !downloadManager) return;
    const now = Date.now();
    const list = storage.getDvrSchedules();
    let changed = false;

    for (const sched of list) {
      if (sched.status === 'scheduled' && now >= sched.startAt && now < sched.endAt) {
        try {
          const task = downloadManager.startRecording({
            title: `[DVR] ${sched.title}`,
            url: sched.streamUrl,
            poster: sched.poster || ''
          });
          storage.updateDvrSchedule(sched.id, { status: 'recording', taskId: task.id });
          changed = true;
        } catch (err) {
          storage.updateDvrSchedule(sched.id, {
            status: 'failed',
            error: err instanceof Error ? err.message : 'Recording failed'
          });
          changed = true;
        }
      } else if (sched.status === 'recording' && now >= sched.endAt) {
        if (sched.taskId) {
          downloadManager.stopRecording(sched.taskId);
        }
        storage.updateDvrSchedule(sched.id, { status: 'completed' });
        changed = true;
      } else if (sched.status === 'scheduled' && now >= sched.endAt + 60000) {
        storage.updateDvrSchedule(sched.id, { status: 'failed', error: 'Missed scheduled start window' });
        changed = true;
      }
    }

    if (changed && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('dvr:updated', storage.getDvrSchedules());
    }
  };

  if (!isSmokeTest) {
    dvrTimer = setInterval(runDvrTick, 5000);
    runDvrTick();
  }

  registerIpcHandlers();
  createWindow();

  if (isSmokeTest) {
    const errors = [];
    mainWindow.webContents.on('console-message', (_, level, message) => {
      if (level >= 3) errors.push(message);
    });
    mainWindow.webContents.on('did-finish-load', async () => {
      try {
        const result = await mainWindow.webContents.executeJavaScript(`
          new Promise((resolve) => {
            const deadline = Date.now() + 5000;
            const check = () => {
              const hasApi = Boolean(window.iptvAPI);
              const hasPlaylistName = Boolean(document.getElementById('playlist-name'));
              const hasServerUrl = Boolean(document.getElementById('server-url'));
              const hasUsername = Boolean(document.getElementById('xtream-user'));
              const hasPassword = Boolean(document.getElementById('xtream-pass'));
              const hasLoginForm = hasPlaylistName && hasServerUrl && hasUsername && hasPassword;
              const hasWorkspace = Boolean(document.querySelector('.sidebar')) && Boolean(document.querySelector('.titlebar'));
              if (hasApi && (hasLoginForm || hasWorkspace)) {
                resolve({
                  ok: true,
                  hasApi,
                  screen: hasLoginForm ? 'login' : 'workspace'
                });
              } else if (Date.now() > deadline) {
                resolve({
                  ok: false,
                  hasApi,
                  hasLoginForm,
                  hasWorkspace,
                  rootLen: (document.getElementById('root')?.innerHTML || '').length
                });
              } else {
                setTimeout(check, 50);
              }
            };
            check();
          })
        `);
        const port = streamProxy.getPort();
        console.log('SMOKE_TEST_RESULT:', JSON.stringify({ ...result, proxyPort: port, consoleErrors: errors }));
        downloadManager?.shutdown();
        streamProxy?.stop();
        app.exit(result.ok && port > 0 && errors.length === 0 ? 0 : 1);
      } catch (err) {
        console.error('SMOKE_TEST_ERROR:', err);
        app.exit(1);
      }
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  if (dvrTimer) clearInterval(dvrTimer);
  companionServer?.stop();
  downloadManager?.shutdown();
  streamProxy?.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
