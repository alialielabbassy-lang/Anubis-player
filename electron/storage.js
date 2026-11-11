const fs = require('fs');
const path = require('path');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function createStorage(dataDir, defaultDownloadDir) {
  ensureDir(dataDir);
  const cacheDir = path.join(dataDir, 'cache');
  ensureDir(cacheDir);

  const files = {
    playlists: path.join(dataDir, 'playlists.json'),
    settings: path.join(dataDir, 'settings.json'),
    favorites: path.join(dataDir, 'favorites.json'),
    history: path.join(dataDir, 'history.json'),
    downloads: path.join(dataDir, 'downloads.json'),
    dvr: path.join(dataDir, 'dvr.json')
  };

  function getDefaultSettings() {
    return {
      downloadDir: defaultDownloadDir,
      maxConcurrentDownloads: 2,
      userAgent: 'VLC/3.0.20 LibVLC/3.0.20',
      liveStreamFormat: 'ts',
      playerEngine: 'auto',
      defaultQuality: 'original',
      ffmpegPath: '',
      companionEnabled: false,
      companionPort: 8787,
      companionRequirePin: true,
      companionPin: String(Math.floor(1000 + Math.random() * 9000)),
      syncFolder: '',
      cloudSyncToken: '',
      cloudSyncGistId: '',
      cloudSyncLastAt: 0,
      cloudSyncAuto: false,
      tmdbApiKey: '',
      openSubtitlesApiKey: '',
      parentalEnabled: false,
      parentalPin: '0000',
      autoHideAdultCategories: true,
      hiddenCategoryIds: { live: [], vod: [], series: [] },
      activeProfileId: 'default',
      profiles: [{ id: 'default', name: 'Main Profile', color: '#22d3ee', isKids: false }],
      customChannelGroups: {}
    };
  }

  function getSettings() {
    const saved = readJson(files.settings, {});
    const merged = { ...getDefaultSettings(), ...saved };
    if (!saved.companionPin) {
      writeJson(files.settings, merged);
    }
    return merged;
  }

  function saveSettings(partial) {
    const next = { ...getSettings(), ...partial };
    writeJson(files.settings, next);
    return next;
  }

  function getPlaylistsState() {
    return readJson(files.playlists, { activePlaylistId: null, items: [] });
  }

  function savePlaylistsState(state) {
    writeJson(files.playlists, state);
    return state;
  }

  function upsertPlaylist(playlist) {
    const state = getPlaylistsState();
    const idx = state.items.findIndex((p) => p.id === playlist.id);
    if (idx >= 0) {
      state.items[idx] = { ...state.items[idx], ...playlist };
    } else {
      state.items.push(playlist);
    }
    state.activePlaylistId = playlist.id;
    return savePlaylistsState(state);
  }

  function setActivePlaylist(id) {
    const state = getPlaylistsState();
    state.activePlaylistId = id;
    const item = state.items.find((p) => p.id === id);
    if (item) {
      item.lastUsedAt = Date.now();
    }
    return savePlaylistsState(state);
  }

  function deletePlaylist(id) {
    const state = getPlaylistsState();
    state.items = state.items.filter((p) => p.id !== id);
    if (state.activePlaylistId === id) {
      state.activePlaylistId = state.items[0]?.id || null;
    }
    clearPlaylistCache(id);
    return savePlaylistsState(state);
  }

  function getScopeKey(playlistId, explicitProfileId) {
    const settings = getSettings();
    const pid = explicitProfileId || settings.activeProfileId || 'default';
    return pid === 'default' ? playlistId : `${playlistId}__${pid}`;
  }

  function getFavorites(playlistId, profileId) {
    const all = readJson(files.favorites, {});
    return all[getScopeKey(playlistId, profileId)] || { live: [], vod: [], series: [] };
  }

  function toggleFavorite(playlistId, mediaType, item, profileId) {
    const scopeKey = getScopeKey(playlistId, profileId);
    const all = readJson(files.favorites, {});
    const current = all[scopeKey] || { live: [], vod: [], series: [] };
    const list = current[mediaType] || [];
    const itemId = String(item.stream_id ?? item.series_id ?? item.id);
    const existsIdx = list.findIndex((entry) => String(entry.stream_id ?? entry.series_id ?? entry.id) === itemId);

    let added = false;
    if (existsIdx >= 0) {
      list.splice(existsIdx, 1);
    } else {
      list.unshift(item);
      added = true;
    }
    current[mediaType] = list;
    all[scopeKey] = current;
    writeJson(files.favorites, all);
    return { favorites: current, added };
  }

  function reorderFavorites(playlistId, mediaType, orderedList, profileId) {
    const scopeKey = getScopeKey(playlistId, profileId);
    const all = readJson(files.favorites, {});
    const current = all[scopeKey] || { live: [], vod: [], series: [] };
    if (Array.isArray(orderedList) && ['live', 'vod', 'series'].includes(mediaType)) {
      current[mediaType] = orderedList;
      all[scopeKey] = current;
      writeJson(files.favorites, all);
    }
    return current;
  }

  function getHistory(playlistId, profileId) {
    const all = readJson(files.history, {});
    return all[getScopeKey(playlistId, profileId)] || [];
  }

  function recordHistory(playlistId, entry, profileId) {
    const scopeKey = getScopeKey(playlistId, profileId);
    const all = readJson(files.history, {});
    const existing = (all[scopeKey] || []).find((item) => item.key === entry.key);
    const list = (all[scopeKey] || []).filter((item) => item.key !== entry.key);
    const ratioWatched =
      entry.progressSec && entry.durationSec && entry.durationSec > 30
        ? entry.progressSec / entry.durationSec >= 0.9
        : false;
    const watched =
      typeof entry.watched === 'boolean'
        ? entry.watched
        : Boolean(existing?.watched || ratioWatched);

    list.unshift({ ...existing, ...entry, watched, updatedAt: Date.now() });
    all[scopeKey] = list.slice(0, 120);
    writeJson(files.history, all);
    return all[scopeKey];
  }

  function toggleWatched(playlistId, entryMeta, profileId) {
    const scopeKey = getScopeKey(playlistId, profileId);
    const all = readJson(files.history, {});
    const current = all[scopeKey] || [];
    const existing = current.find((item) => item.key === entryMeta.key);
    const nextWatched = typeof entryMeta.watched === 'boolean' ? entryMeta.watched : !existing?.watched;
    const rest = current.filter((item) => item.key !== entryMeta.key);
    const nextEntry = {
      ...existing,
      ...entryMeta,
      watched: nextWatched,
      progressSec: nextWatched ? entryMeta.durationSec || existing?.progressSec || 0 : 0,
      updatedAt: existing?.updatedAt || Date.now()
    };
    if (existing) {
      rest.unshift(nextEntry);
    } else if (nextWatched) {
      rest.unshift(nextEntry);
    }
    all[scopeKey] = rest.slice(0, 120);
    writeJson(files.history, all);
    return all[scopeKey];
  }

  function removeHistoryItem(playlistId, key, profileId) {
    const scopeKey = getScopeKey(playlistId, profileId);
    const all = readJson(files.history, {});
    all[scopeKey] = (all[scopeKey] || []).filter((item) => item.key !== key);
    writeJson(files.history, all);
    return all[scopeKey];
  }

  function clearHistory(playlistId, profileId) {
    const scopeKey = getScopeKey(playlistId, profileId);
    const all = readJson(files.history, {});
    all[scopeKey] = [];
    writeJson(files.history, all);
    return [];
  }

  function upsertProfile(profile) {
    const settings = getSettings();
    const list = Array.isArray(settings.profiles) && settings.profiles.length > 0
      ? [...settings.profiles]
      : [{ id: 'default', name: 'Main Profile', color: '#22d3ee', isKids: false }];
    const id = profile.id || `prof_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const nextEntry = {
      id,
      name: String(profile.name || 'Profile').trim() || 'Profile',
      avatar: profile.avatar || '👤',
      color: profile.color || '#6366f1',
      isKids: Boolean(profile.isKids)
    };
    const idx = list.findIndex((p) => p.id === id);
    if (idx >= 0) list[idx] = nextEntry;
    else list.push(nextEntry);
    return saveSettings({ profiles: list, activeProfileId: id, kidsMode: Boolean(nextEntry.isKids) });
  }

  function deleteProfile(id) {
    if (id === 'default') return getSettings();
    const settings = getSettings();
    const list = (settings.profiles || []).filter((p) => p.id !== id);
    const activeProfileId = settings.activeProfileId === id ? 'default' : settings.activeProfileId;
    return saveSettings({ profiles: list, activeProfileId });
  }

  function getCustomGroups(playlistId) {
    const settings = getSettings();
    return settings.customChannelGroups?.[playlistId] || [];
  }

  function saveCustomGroup(playlistId, group) {
    const settings = getSettings();
    const allGroups = { ...(settings.customChannelGroups || {}) };
    const list = [...(allGroups[playlistId] || [])];
    const id = group.id || `grp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const next = {
      id,
      name: String(group.name || 'Custom Group').trim() || 'Custom Group',
      channelIds: Array.isArray(group.channelIds) ? group.channelIds.map(String) : []
    };
    const idx = list.findIndex((g) => g.id === id);
    if (idx >= 0) list[idx] = next;
    else list.push(next);
    allGroups[playlistId] = list;
    saveSettings({ customChannelGroups: allGroups });
    return list;
  }

  function deleteCustomGroup(playlistId, groupId) {
    const settings = getSettings();
    const allGroups = { ...(settings.customChannelGroups || {}) };
    allGroups[playlistId] = (allGroups[playlistId] || []).filter((g) => g.id !== groupId);
    saveSettings({ customChannelGroups: allGroups });
    return allGroups[playlistId];
  }

  function getPlaylistSyncKey(playlist) {
    if (!playlist) return 'default';
    if (playlist.type === 'xtream' && playlist.serverUrl && playlist.username) {
      return `xtream:${playlist.serverUrl.toLowerCase()}|${playlist.username}`;
    }
    return `m3u:${playlist.name || playlist.id}`;
  }

  function mergeFavoriteList(localList = [], remoteList = []) {
    const map = new Map();
    for (const item of [...localList, ...remoteList]) {
      const itemId = String(item.stream_id ?? item.series_id ?? item.id ?? '');
      if (itemId && !map.has(itemId)) {
        map.set(itemId, item);
      }
    }
    return Array.from(map.values());
  }

  function mergeHistoryLists(localList = [], remoteList = []) {
    const map = new Map();
    for (const item of [...localList, ...remoteList]) {
      if (!item?.key) continue;
      const prev = map.get(item.key);
      if (!prev || (item.updatedAt || 0) > (prev.updatedAt || 0)) {
        map.set(item.key, item);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 80);
  }

  function exportSyncData(playlistId) {
    const playlists = getPlaylistsState();
    const playlist = playlists.items.find((p) => p.id === playlistId);
    const syncKey = getPlaylistSyncKey(playlist);
    return {
      version: 1,
      updatedAt: Date.now(),
      syncKey,
      favorites: getFavorites(playlistId),
      history: getHistory(playlistId)
    };
  }

  function applyImportedSyncData(playlistId, data, { replaceFavorites = false } = {}) {
    if (!data || typeof data !== 'object') {
      throw new Error('Invalid sync file.');
    }
    const scopeKey = getScopeKey(playlistId);
    const allFavs = readJson(files.favorites, {});
    const currentFavs = allFavs[scopeKey] || { live: [], vod: [], series: [] };
    const incFavs = data.favorites || { live: [], vod: [], series: [] };

    const nextFavs = replaceFavorites
      ? {
          live: Array.isArray(incFavs.live) ? incFavs.live : [],
          vod: Array.isArray(incFavs.vod) ? incFavs.vod : [],
          series: Array.isArray(incFavs.series) ? incFavs.series : []
        }
      : {
          live: mergeFavoriteList(currentFavs.live, incFavs.live),
          vod: mergeFavoriteList(currentFavs.vod, incFavs.vod),
          series: mergeFavoriteList(currentFavs.series, incFavs.series)
        };

    allFavs[scopeKey] = nextFavs;
    writeJson(files.favorites, allFavs);

    const allHist = readJson(files.history, {});
    const currentHist = allHist[scopeKey] || [];
    const nextHist = mergeHistoryLists(currentHist, Array.isArray(data.history) ? data.history : []);
    allHist[scopeKey] = nextHist;
    writeJson(files.history, allHist);

    return { favorites: nextFavs, history: nextHist };
  }

  function syncWithFolder(playlistId, { pullOnly = false } = {}) {
    const settings = getSettings();
    if (!settings.syncFolder || !fs.existsSync(settings.syncFolder)) return null;

    const playlists = getPlaylistsState();
    const playlist = playlists.items.find((p) => p.id === playlistId);
    if (!playlist) return null;

    const syncKey = getPlaylistSyncKey(playlist);
    const syncPath = path.join(settings.syncFolder, 'streamvault-sync.json');
    const store = readJson(syncPath, { accounts: {} });
    const remote = store.accounts?.[syncKey];

    let result;
    if (remote) {
      result = applyImportedSyncData(playlistId, remote, { replaceFavorites: false });
    } else {
      result = {
        favorites: getFavorites(playlistId),
        history: getHistory(playlistId)
      };
    }

    if (!pullOnly) {
      store.accounts = store.accounts || {};
      store.accounts[syncKey] = {
        version: 1,
        updatedAt: Date.now(),
        syncKey,
        favorites: result.favorites,
        history: result.history
      };
      writeJson(syncPath, store);
    }

    return result;
  }

  function getDownloads() {
    return readJson(files.downloads, []);
  }

  function saveDownloads(downloads) {
    writeJson(files.downloads, downloads);
  }

  function getDvrSchedules() {
    return readJson(files.dvr, []);
  }

  function addDvrSchedule(sched) {
    const list = getDvrSchedules();
    const record = {
      id: sched.id || `dvr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      status: 'scheduled',
      createdAt: Date.now(),
      ...sched
    };
    list.unshift(record);
    writeJson(files.dvr, list.slice(0, 100));
    return getDvrSchedules();
  }

  function updateDvrSchedule(id, patch) {
    const list = getDvrSchedules();
    const idx = list.findIndex((s) => s.id === id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...patch };
      writeJson(files.dvr, list);
    }
    return list;
  }

  function deleteDvrSchedule(id) {
    const list = getDvrSchedules().filter((s) => s.id !== id);
    writeJson(files.dvr, list);
    return list;
  }

  function getCachePath(playlistId) {
    const safeId = String(playlistId).replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(cacheDir, `${safeId}.json`);
  }

  function getPlaylistCache(playlistId) {
    return readJson(getCachePath(playlistId), null);
  }

  function savePlaylistCache(playlistId, catalog) {
    writeJson(getCachePath(playlistId), { ...catalog, cachedAt: Date.now() });
  }

  function clearPlaylistCache(playlistId) {
    const p = getCachePath(playlistId);
    if (fs.existsSync(p)) {
      try { fs.unlinkSync(p); } catch {}
    }
  }

  return {
    dataDir,
    ensureDir,
    getSettings,
    saveSettings,
    getPlaylistsState,
    upsertPlaylist,
    setActivePlaylist,
    deletePlaylist,
    getFavorites,
    toggleFavorite,
    reorderFavorites,
    getHistory,
    recordHistory,
    toggleWatched,
    removeHistoryItem,
    clearHistory,
    upsertProfile,
    deleteProfile,
    getCustomGroups,
    saveCustomGroup,
    deleteCustomGroup,
    exportSyncData,
    applyImportedSyncData,
    syncWithFolder,
    getDownloads,
    saveDownloads,
    getDvrSchedules,
    addDvrSchedule,
    updateDvrSchedule,
    deleteDvrSchedule,
    getPlaylistCache,
    savePlaylistCache,
    clearPlaylistCache
  };
}

module.exports = { createStorage, ensureDir };
