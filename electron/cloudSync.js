const https = require('https');

function githubRequest(method, apiPath, token, bodyObj = null) {
  return new Promise((resolve, reject) => {
    const cleanToken = String(token || '').trim();
    if (!cleanToken) {
      reject(new Error('GitHub Personal Access Token (gist scope) is required.'));
      return;
    }

    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const headers = {
      'User-Agent': 'StreamVault-IPTV-Player',
      'Accept': 'application/vnd.github+json',
      'Authorization': `Bearer ${cleanToken}`
    };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = https.request(
      `https://api.github.com${apiPath}`,
      { method, headers, timeout: 15000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = { message: text };
          }
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            reject(new Error(parsed?.message || `GitHub API returned HTTP ${res.statusCode}`));
          }
        });
      }
    );

    req.on('timeout', () => req.destroy(new Error('Cloud sync request timed out')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const SYNC_FILENAME = 'streamvault-cloud-sync.json';

/**
 * Pulls and merges remote cloud Gist state with local playlist favorites & history,
 * then pushes the merged dataset back (creating a private Gist on first run if gistId is empty).
 */
async function syncPlaylistWithCloud(storage, playlistId, requestFn = githubRequest) {
  const settings = storage.getSettings();
  const token = String(settings.cloudSyncToken || '').trim();
  let gistId = String(settings.cloudSyncGistId || '').trim();

  if (!token) {
    throw new Error('Cloud sync token is not configured.');
  }

  const localData = storage.exportSyncData(playlistId);
  const syncKey = localData.syncKey;

  let store = { accounts: {} };
  if (gistId) {
    const gist = await requestFn('GET', `/gists/${encodeURIComponent(gistId)}`, token);
    const fileEntry = gist?.files?.[SYNC_FILENAME];
    if (fileEntry?.content) {
      try {
        const parsed = JSON.parse(fileEntry.content);
        if (parsed && typeof parsed === 'object') {
          store = parsed;
        }
      } catch {
        // Ignore malformed remote JSON and overwrite cleanly
      }
    }
  }

  const remoteAccount = store.accounts?.[syncKey];
  let mergedResult;
  if (remoteAccount) {
    mergedResult = storage.applyImportedSyncData(playlistId, remoteAccount, { replaceFavorites: false });
  } else {
    mergedResult = {
      favorites: localData.favorites,
      history: localData.history
    };
  }

  store.accounts = store.accounts || {};
  store.accounts[syncKey] = {
    version: 1,
    updatedAt: Date.now(),
    syncKey,
    favorites: mergedResult.favorites,
    history: mergedResult.history
  };

  const body = {
    description: 'StreamVault IPTV Favorites & Watch Progress Sync',
    files: {
      [SYNC_FILENAME]: {
        content: JSON.stringify(store, null, 2)
      }
    }
  };

  if (gistId) {
    await requestFn('PATCH', `/gists/${encodeURIComponent(gistId)}`, token, body);
  } else {
    const created = await requestFn('POST', '/gists', token, { ...body, public: false });
    gistId = String(created.id || '');
  }

  const now = Date.now();
  storage.saveSettings({
    cloudSyncGistId: gistId,
    cloudSyncLastAt: now
  });

  return {
    gistId,
    updatedAt: now,
    favorites: mergedResult.favorites,
    history: mergedResult.history
  };
}

module.exports = {
  SYNC_FILENAME,
  githubRequest,
  syncPlaylistWithCloud
};
