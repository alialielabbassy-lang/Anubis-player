const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { buildStreamUrl, fetchSeriesInfo } = require('./xtream');
const { normalizeSearchText, isAdultCategoryName } = require('./textUtils');

function getLanIpv4Addresses() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips.length > 0 ? ips : ['127.0.0.1'];
}

function generateFavoritesM3u(playlist, favorites, liveFormat = 'ts') {
  const lines = ['#EXTM3U'];
  if (!playlist || !favorites) return lines.join('\n');

  for (const ch of favorites.live || []) {
    const url = buildStreamUrl(playlist, 'live', ch, liveFormat);
    if (!url) continue;
    const logo = ch.stream_icon ? ` tvg-logo="${String(ch.stream_icon).replace(/"/g, '')}"` : '';
    const tvgId = ch.epg_channel_id ? ` tvg-id="${String(ch.epg_channel_id).replace(/"/g, '')}"` : '';
    lines.push(`#EXTINF:-1${tvgId}${logo} group-title="Favorites - Live TV",${ch.name || 'Channel'}`);
    lines.push(url);
  }

  for (const movie of favorites.vod || []) {
    const url = buildStreamUrl(playlist, 'vod', movie, liveFormat);
    if (!url) continue;
    const logo = movie.stream_icon ? ` tvg-logo="${String(movie.stream_icon).replace(/"/g, '')}"` : '';
    lines.push(`#EXTINF:-1${logo} group-title="Favorites - Movies",${movie.name || 'Movie'}`);
    lines.push(url);
  }

  return lines.join('\n');
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx > 0) {
      out[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return out;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1024 * 512) {
        req.destroy();
        reject(new Error('Body too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function createCompanionServer({ storage, getProxyPort, onFavoritesChanged, onHistoryChanged, onRemoteCommand }) {
  let server = null;
  let activePort = 0;
  let pcPlaybackState = {
    active: false,
    title: '',
    subtitle: '',
    mediaType: '',
    playing: false,
    currentTime: 0,
    duration: 0,
    volume: 1,
    muted: false,
    quality: 'original'
  };

  function setPcPlaybackState(nextState) {
    pcPlaybackState = { ...pcPlaybackState, ...(nextState || {}) };
  }

  function getActiveContext() {
    const settings = storage.getSettings();
    const plState = storage.getPlaylistsState();
    const playlist = plState.items.find((p) => p.id === plState.activePlaylistId) || null;
    return { settings, playlist };
  }

  function isAuthorized(req, reqUrl, settings) {
    if (!settings.companionRequirePin) return true;
    const pin = String(settings.companionPin || '');
    const queryPin = reqUrl.searchParams.get('pin');
    if (queryPin && queryPin === pin) return true;
    const cookies = parseCookies(req.headers.cookie);
    return cookies.sv_pin === pin;
  }

  function getStatus() {
    const settings = storage.getSettings();
    const enabled = Boolean(server && activePort > 0);
    const ips = getLanIpv4Addresses();
    const pinParam = settings.companionRequirePin ? `?pin=${encodeURIComponent(settings.companionPin || '')}` : '';
    return {
      enabled,
      port: activePort,
      pin: settings.companionPin || '',
      requirePin: Boolean(settings.companionRequirePin),
      urls: enabled ? ips.map((ip) => `http://${ip}:${activePort}/`) : [],
      m3uUrls: enabled ? ips.map((ip) => `http://${ip}:${activePort}/favorites.m3u${pinParam}`) : []
    };
  }

  function forwardToLocalProxy(req, res, targetProxyPath) {
    const proxyPort = getProxyPort();
    if (!proxyPort) {
      res.writeHead(503);
      res.end('Stream proxy unavailable');
      return;
    }

    const headers = {};
    if (req.headers.range) headers.Range = req.headers.range;

    const proxyReq = http.request(
      `http://127.0.0.1:${proxyPort}${targetProxyPath}`,
      { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
        if (req.method === 'HEAD') {
          proxyRes.resume();
          res.end();
          return;
        }
        proxyRes.pipe(res);
      }
    );

    req.on('close', () => {
      try { proxyReq.destroy(); } catch {}
    });
    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502);
        res.end(err.message);
      }
    });
    proxyReq.end();
  }

  async function handleRequest(req, res) {
    const reqUrl = new URL(req.url, `http://127.0.0.1:${activePort || 8787}`);
    const pathname = reqUrl.pathname;
    const { settings, playlist } = getActiveContext();

    if (pathname === '/assets/hls.min.js') {
      const hlsDist = path.join(__dirname, '..', 'node_modules', 'hls.js', 'dist', 'hls.min.js');
      if (fs.existsSync(hlsDist)) {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        fs.createReadStream(hlsDist).pipe(res);
      } else {
        res.writeHead(404);
        res.end('');
      }
      return;
    }

    if (pathname === '/icon.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
      res.end(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">' +
          '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
          '<stop offset="0%" stop-color="#22d3ee"/><stop offset="100%" stop-color="#6366f1"/>' +
          '</linearGradient></defs>' +
          '<rect width="128" height="128" rx="28" fill="#080b12"/>' +
          '<rect x="14" y="14" width="100" height="100" rx="22" fill="url(#g)" opacity="0.18"/>' +
          '<polygon points="48,38 92,64 48,90" fill="url(#g)"/>' +
          '</svg>'
      );
      return;
    }

    if (pathname === '/manifest.webmanifest') {
      res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' });
      res.end(
        JSON.stringify({
          name: 'StreamVault IPTV Companion',
          short_name: 'StreamVault',
          start_url: '/',
          display: 'standalone',
          background_color: '#080b12',
          theme_color: '#22d3ee',
          icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }]
        })
      );
      return;
    }

    if (pathname === '/sw.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end('self.addEventListener("install", () => self.skipWaiting()); self.addEventListener("fetch", () => {});');
      return;
    }

    if (pathname === '/') {
      const headers = { 'Content-Type': 'text/html; charset=utf-8' };
      const queryPin = reqUrl.searchParams.get('pin');
      if (queryPin && settings.companionRequirePin && queryPin === String(settings.companionPin || '')) {
        headers['Set-Cookie'] = `sv_pin=${encodeURIComponent(settings.companionPin || '')}; Path=/; HttpOnly; SameSite=Lax`;
      }
      res.writeHead(200, headers);
      res.end(COMPANION_HTML);
      return;
    }

    if (pathname === '/api/auth' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (!settings.companionRequirePin || String(body.pin || '') === String(settings.companionPin || '')) {
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Set-Cookie': `sv_pin=${encodeURIComponent(settings.companionPin || '')}; Path=/; HttpOnly; SameSite=Lax`
          });
          res.end(JSON.stringify({ ok: true }));
        } else {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Incorrect PIN' }));
        }
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Bad request' }));
      }
      return;
    }

    if (!isAuthorized(req, reqUrl, settings)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'PIN required', requirePin: true }));
      return;
    }

    if (pathname === '/favorites.m3u') {
      const favs = playlist ? storage.getFavorites(playlist.id) : { live: [], vod: [], series: [] };
      const m3u = generateFavoritesM3u(playlist, favs, settings.liveStreamFormat || 'ts');
      res.writeHead(200, {
        'Content-Type': 'audio/x-mpegurl; charset=utf-8',
        'Content-Disposition': 'inline; filename="favorites.m3u"'
      });
      res.end(m3u);
      return;
    }

    if (pathname === '/api/state') {
      const favs = playlist ? storage.getFavorites(playlist.id) : { live: [], vod: [], series: [] };
      const hist = playlist ? storage.getHistory(playlist.id) : [];
      const cache = playlist ? storage.getPlaylistCache(playlist.id) : null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          playlistName: playlist?.name || 'No Active Playlist',
          playlistId: playlist?.id || null,
          favorites: favs,
          history: hist.map((h) => ({
            key: h.key,
            mediaType: h.mediaType,
            title: h.title,
            subtitle: h.subtitle,
            poster: h.poster,
            extension: h.extension,
            progressSec: h.progressSec,
            durationSec: h.durationSec,
            updatedAt: h.updatedAt,
            rawItem: h.rawItem
          })),
          counts: {
            live: cache?.liveStreams?.length || 0,
            vod: cache?.vodStreams?.length || 0,
            series: cache?.seriesList?.length || 0
          }
        })
      );
      return;
    }

    if (pathname === '/api/search') {
      const q = normalizeSearchText(reqUrl.searchParams.get('q') || '');
      const cache = playlist ? storage.getPlaylistCache(playlist.id) : null;

      const blockedIds = (mediaKey, categoriesList) => {
        if (!settings.parentalEnabled) return new Set();
        const set = new Set((settings.hiddenCategoryIds?.[mediaKey] || []).map(String));
        if (settings.autoHideAdultCategories) {
          for (const c of categoriesList || []) {
            if (isAdultCategoryName(c.category_name)) {
              set.add(String(c.category_id));
            }
          }
        }
        return set;
      };

      const filterTop = (arr, hiddenSet, limit = 30) =>
        (arr || [])
          .filter((x) => {
            if (hiddenSet.has(String(x.category_id || ''))) return false;
            return !q || normalizeSearchText(x.name || '').includes(q);
          })
          .slice(0, limit);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          live: filterTop(cache?.liveStreams, blockedIds('live', cache?.liveCategories), 30),
          vod: filterTop(cache?.vodStreams, blockedIds('vod', cache?.vodCategories), 30),
          series: filterTop(cache?.seriesList, blockedIds('series', cache?.seriesCategories), 30)
        })
      );
      return;
    }

    if (pathname === '/api/remote/state') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(pcPlaybackState));
      return;
    }

    if (pathname === '/api/remote/command' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (onRemoteCommand) {
          onRemoteCommand(body);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false }));
      }
      return;
    }

    if (pathname.startsWith('/api/series/')) {
      const seriesId = pathname.split('/').pop();
      if (!playlist || playlist.type !== 'xtream') {
        res.writeHead(404);
        res.end('{}');
        return;
      }
      try {
        const info = await fetchSeriesInfo(playlist, seriesId, settings.userAgent);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(info || {}));
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (pathname === '/api/favorites/toggle' && req.method === 'POST') {
      if (!playlist) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'No active playlist' }));
        return;
      }
      try {
        const body = await readJsonBody(req);
        const { mediaType, item } = body;
        if (!['live', 'vod', 'series'].includes(mediaType) || !item) {
          res.writeHead(400);
          res.end('Invalid payload');
          return;
        }
        const result = storage.toggleFavorite(playlist.id, mediaType, item);
        if (onFavoritesChanged) onFavoritesChanged(playlist.id, result.favorites);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch {
        res.writeHead(400);
        res.end('Bad request');
      }
      return;
    }

    if (pathname === '/play') {
      if (!playlist) {
        res.writeHead(404);
        res.end('No active playlist');
        return;
      }
      const mediaType = reqUrl.searchParams.get('mediaType') || 'live';
      const id = reqUrl.searchParams.get('id');
      const ext = reqUrl.searchParams.get('ext') || 'mp4';
      const quality = reqUrl.searchParams.get('quality') || 'original';
      const start = reqUrl.searchParams.get('start') || '0';
      const directUrl = reqUrl.searchParams.get('directUrl') || '';

      const streamUrl =
        directUrl ||
        buildStreamUrl(
          playlist,
          mediaType,
          { stream_id: id, id, container_extension: ext },
          settings.liveStreamFormat || 'ts'
        );

      const lower = streamUrl.toLowerCase();
      const useTranscode =
        quality !== 'original' ||
        (mediaType === 'live' && !lower.endsWith('.m3u8')) ||
        lower.endsWith('.mkv') ||
        lower.endsWith('.avi');

      if (useTranscode) {
        const mode = quality !== 'original' ? 'h264' : 'remux';
        forwardToLocalProxy(
          req,
          res,
          `/transcode?url=${encodeURIComponent(streamUrl)}&mode=${mode}&quality=${encodeURIComponent(
            quality
          )}&live=${mediaType === 'live' ? 1 : 0}&start=${encodeURIComponent(start)}`
        );
      } else {
        forwardToLocalProxy(req, res, `/stream?url=${encodeURIComponent(streamUrl)}`);
      }

      if (req.method !== 'HEAD' && reqUrl.searchParams.get('title')) {
        const hist = storage.recordHistory(playlist.id, {
          key: `${mediaType}:${id}`,
          mediaType,
          title: reqUrl.searchParams.get('title'),
          poster: reqUrl.searchParams.get('poster') || '',
          extension: ext,
          streamUrl,
          progressSec: Number(start) || 0
        });
        if (onHistoryChanged) onHistoryChanged(playlist.id, hist);
      }
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  }

  function start() {
    if (server) return Promise.resolve(getStatus());
    const settings = storage.getSettings();
    const desiredPort = Number(settings.companionPort) || 8787;

    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        handleRequest(req, res).catch((err) => {
          if (!res.headersSent) {
            res.writeHead(500);
            res.end(err.message);
          }
        });
      });

      const listenOn = (portToTry) => {
        srv.once('error', (err) => {
          if (err.code === 'EADDRINUSE' && portToTry !== 0) {
            listenOn(0);
          } else {
            reject(err);
          }
        });
        srv.listen(portToTry, '0.0.0.0', () => {
          server = srv;
          activePort = srv.address().port;
          resolve(getStatus());
        });
      };

      listenOn(desiredPort);
    });
  }

  function stop() {
    if (server) {
      server.close();
      server = null;
      activePort = 0;
    }
    return getStatus();
  }

  return {
    start,
    stop,
    getStatus,
    setPcPlaybackState
  };
}

const COMPANION_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0" />
  <meta name="theme-color" content="#080b12" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
  <title>StreamVault — Phone & TV Companion</title>
  <style>
    :root { --bg:#080b12; --card:#141b2b; --accent:#22d3ee; --text:#f1f5f9; --muted:#94a3b8; --danger:#f43f5e; --indigo:#6366f1; }
    * { box-sizing:border-box; margin:0; padding:0; }
    body { background:var(--bg); color:var(--text); font-family:system-ui,-apple-system,sans-serif; padding-bottom:44px; }
    *:focus-visible, .tv-focus:focus { outline:3px solid var(--accent); outline-offset:2px; }
    header { position:sticky; top:0; z-index:20; background:rgba(14,19,31,.95); backdrop-filter:blur(10px); padding:14px 16px; border-bottom:1px solid rgba(255,255,255,.08); display:flex; align-items:center; justify-content:space-between; gap:10px; }
    .brand { font-weight:800; font-size:17px; color:var(--accent); }
    .tabs { display:flex; gap:8px; padding:12px 16px; overflow-x:auto; }
    .tab { padding:8px 14px; border-radius:99px; border:1px solid rgba(255,255,255,.1); background:var(--card); color:var(--muted); font-weight:600; font-size:13px; cursor:pointer; white-space:nowrap; }
    .tab.active { background:var(--accent); color:#04131a; border-color:transparent; }
    .search { padding:0 16px 12px; display:flex; gap:8px; }
    .search input { flex:1; height:40px; border-radius:10px; border:1px solid rgba(255,255,255,.12); background:var(--card); color:var(--text); padding:0 12px; font-size:14px; }
    .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(168px,1fr)); gap:12px; padding:4px 16px 20px; }
    .card { background:var(--card); border:1px solid rgba(255,255,255,.08); border-radius:12px; overflow:hidden; display:flex; flex-direction:column; cursor:pointer; transition:transform .12s, border-color .12s; }
    .card:hover, .card:focus { border-color:var(--accent); transform:translateY(-1px); }
    .thumb { aspect-ratio:16/10; background:#0d1320; display:flex; align-items:center; justify-content:center; overflow:hidden; position:relative; }
    .thumb img { width:100%; height:100%; object-fit:cover; }
    .card-body { padding:10px; display:flex; align-items:center; justify-content:space-between; gap:6px; }
    .title { font-size:13px; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .sub { font-size:11px; color:var(--muted); margin-top:2px; }
    .card-actions { display:flex; gap:4px; flex-shrink:0; }
    .icon-action { border:none; background:rgba(255,255,255,.07); color:var(--muted); width:30px; height:30px; border-radius:8px; font-size:14px; cursor:pointer; display:flex; align-items:center; justify-content:center; }
    .icon-action.on { color:var(--danger); }
    .icon-action.cast:hover { color:var(--accent); background:rgba(34,211,238,.16); }
    .pin-box { max-width:340px; margin:70px auto; background:var(--card); border:1px solid rgba(255,255,255,.12); border-radius:16px; padding:24px; text-align:center; }
    .pin-box input { width:100%; height:44px; font-size:20px; text-align:center; letter-spacing:8px; margin:14px 0; border-radius:10px; border:1px solid rgba(255,255,255,.15); background:#0b101b; color:var(--text); }
    .btn { height:40px; padding:0 16px; border-radius:10px; border:none; background:var(--accent); color:#04131a; font-weight:700; font-size:14px; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:6px; }
    .btn-ghost { background:rgba(255,255,255,.09); color:var(--text); border:1px solid rgba(255,255,255,.1); }
    .btn-danger { background:rgba(244,63,94,.22); color:#fda4af; border:1px solid rgba(244,63,94,.4); }
    .remote-panel { max-width:480px; margin:8px auto 24px; padding:0 16px; display:flex; flex-direction:column; gap:14px; }
    .remote-card { background:var(--card); border:1px solid rgba(255,255,255,.1); border-radius:16px; padding:18px; }
    .remote-pad { display:grid; grid-template-columns:repeat(3, 1fr); gap:10px; margin-top:14px; }
    .player-modal { position:fixed; inset:0; background:#000; z-index:50; display:none; flex-direction:column; }
    .player-modal.open { display:flex; }
    .player-head { padding:12px 16px; background:rgba(14,19,31,.92); display:flex; align-items:center; justify-content:space-between; gap:10px; }
    video { flex:1; width:100%; background:#000; max-height:calc(100vh - 64px); }
    select { height:34px; background:var(--card); color:var(--text); border:1px solid rgba(255,255,255,.15); border-radius:8px; padding:0 8px; }
    .empty { text-align:center; padding:40px 20px; color:var(--muted); font-size:14px; }
  </style>
</head>
<body>
  <header>
    <div>
      <div class="brand">StreamVault</div>
      <div id="pl-name" style="font-size:11.5px;color:var(--muted);">Synced with PC</div>
    </div>
    <a id="m3u-dl" href="/favorites.m3u" style="color:var(--accent);font-size:12.5px;font-weight:700;text-decoration:none;">Favorites.m3u</a>
  </header>

  <div id="pin-view" class="pin-box" style="display:none;">
    <h3>Enter Companion PIN</h3>
    <p style="font-size:12.5px;color:var(--muted);margin-top:6px;">Shown on your PC app under Phone & TV Sync</p>
    <input id="pin-input" type="password" inputmode="numeric" maxlength="6" placeholder="••••" />
    <div id="pin-err" style="color:var(--danger);font-size:12px;margin-bottom:8px;"></div>
    <button class="btn" style="width:100%;" onclick="submitPin()">Unlock</button>
  </div>

  <div id="app-view" style="display:none;">
    <div class="tabs">
      <button class="tab tv-focus active" tabindex="0" onclick="switchTab('fav', this)">Favorites</button>
      <button class="tab tv-focus" tabindex="0" onclick="switchTab('recent', this)">Recently Watched</button>
      <button class="tab tv-focus" tabindex="0" onclick="switchTab('browse', this)">Browse & Search</button>
      <button class="tab tv-focus" tabindex="0" onclick="switchTab('remote', this)">PC Remote</button>
    </div>

    <div id="search-bar" class="search" style="display:none;">
      <input id="search-input" class="tv-focus" type="text" placeholder="Search Live TV, Movies, Series (Arabic/English)..." oninput="debouncedSearch()" />
    </div>

    <div id="content"></div>
  </div>

  <div id="player-modal" class="player-modal">
    <div class="player-head">
      <button class="btn tv-focus" style="height:34px;" onclick="closePlayer()">← Back</button>
      <div id="player-title" style="flex:1;font-weight:700;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></div>
      <select id="quality-select" onchange="reloadWithQuality()">
        <option value="original">Original</option>
        <option value="720p">720p</option>
        <option value="480p">480p</option>
        <option value="360p">360p</option>
      </select>
    </div>
    <video id="video-el" controls playsinline autoplay></video>
  </div>

  <script src="/assets/hls.min.js"></script>
  <script>
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    let state = { favorites:{ live:[], vod:[], series:[] }, history:[] };
    let remoteState = { active:false, title:'', subtitle:'', playing:false, volume:1, muted:false, currentTime:0, duration:0 };
    let currentTab = 'fav';
    let currentPlay = null;
    let hls = null;
    let searchTimer = null;
    let remotePollTimer = null;

    async function loadState() {
      const res = await fetch('/api/state');
      if (res.status === 401) {
        document.getElementById('pin-view').style.display = 'block';
        document.getElementById('app-view').style.display = 'none';
        return;
      }
      state = await res.json();
      document.getElementById('pin-view').style.display = 'none';
      document.getElementById('app-view').style.display = 'block';
      document.getElementById('pl-name').textContent = state.playlistName + ' • Live Sync';
      render();
    }

    async function submitPin() {
      const pin = document.getElementById('pin-input').value.trim();
      const res = await fetch('/api/auth', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ pin })
      });
      if (!res.ok) {
        document.getElementById('pin-err').textContent = 'Incorrect PIN';
        return;
      }
      loadState();
    }

    function switchTab(tab, btn) {
      currentTab = tab;
      document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
      if (btn) btn.classList.add('active');
      document.getElementById('search-bar').style.display = tab === 'browse' ? 'flex' : 'none';
      clearInterval(remotePollTimer);
      if (tab === 'browse') {
        runSearch();
      } else if (tab === 'remote') {
        loadRemoteState();
        remotePollTimer = setInterval(loadRemoteState, 2000);
      } else {
        render();
      }
    }

    async function sendRemoteCommand(action, extra) {
      await fetch('/api/remote/command', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ action, ...(extra || {}) })
      });
      setTimeout(loadRemoteState, 250);
    }

    async function loadRemoteState() {
      try {
        const res = await fetch('/api/remote/state');
        if (res.ok) {
          remoteState = await res.json();
          if (currentTab === 'remote') renderRemote();
        }
      } catch {}
    }

    function fmtSec(sec) {
      const s = Math.max(0, Math.floor(sec || 0));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const r = s % 60;
      const p = (n) => (n < 10 ? '0' + n : '' + n);
      return h > 0 ? h + ':' + p(m) + ':' + p(r) : m + ':' + p(r);
    }

    function renderRemote() {
      const root = document.getElementById('content');
      if (currentTab !== 'remote') return;
      root.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'remote-panel';

      const statusCard = document.createElement('div');
      statusCard.className = 'remote-card';
      statusCard.innerHTML =
        '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--accent);">PC Player Status</div>' +
        '<div id="rm-title" style="font-size:17px;font-weight:700;margin-top:6px;"></div>' +
        '<div id="rm-sub" style="font-size:12.5px;color:var(--muted);margin-top:4px;"></div>';
      statusCard.querySelector('#rm-title').textContent = remoteState.active ? remoteState.title : 'Nothing Playing on PC';
      statusCard.querySelector('#rm-sub').textContent = remoteState.active
        ? ((remoteState.playing ? 'Playing' : 'Paused') +
          (remoteState.mediaType !== 'live' ? ' • ' + fmtSec(remoteState.currentTime) + (remoteState.duration ? ' / ' + fmtSec(remoteState.duration) : '') : ' • LIVE'))
        : 'Pick any item in Favorites or Browse and tap TV icon to play on PC.';
      wrap.appendChild(statusCard);

      const ctrlCard = document.createElement('div');
      ctrlCard.className = 'remote-card';
      ctrlCard.innerHTML =
        '<div style="font-size:13px;font-weight:700;">Controls</div>' +
        '<div class="remote-pad">' +
        '  <button class="btn btn-ghost tv-focus" onclick="sendRemoteCommand(\\'zap\\',{value:-1})">Prev Ch</button>' +
        '  <button class="btn tv-focus" onclick="sendRemoteCommand(\\'togglePlay\\')">' + (remoteState.playing ? 'Pause' : 'Play') + '</button>' +
        '  <button class="btn btn-ghost tv-focus" onclick="sendRemoteCommand(\\'zap\\',{value:1})">Next Ch</button>' +
        '  <button class="btn btn-ghost tv-focus" onclick="sendRemoteCommand(\\'seek\\',{value:-10})">-10s</button>' +
        '  <button class="btn btn-ghost tv-focus" onclick="sendRemoteCommand(\\'mute\\')">' + (remoteState.muted ? 'Unmute' : 'Mute') + '</button>' +
        '  <button class="btn btn-ghost tv-focus" onclick="sendRemoteCommand(\\'seek\\',{value:10})">+10s</button>' +
        '  <button class="btn btn-ghost tv-focus" onclick="sendRemoteCommand(\\'fullscreen\\')">Fullscreen</button>' +
        '  <button class="btn btn-ghost tv-focus" onclick="sendRemoteCommand(\\'nextEpisode\\')">Next Ep</button>' +
        '  <button class="btn btn-danger tv-focus" onclick="sendRemoteCommand(\\'close\\')">Close</button>' +
        '</div>' +
        '<div style="margin-top:16px;">' +
        '  <div style="font-size:12px;color:var(--muted);margin-bottom:6px;">PC Volume: ' + Math.round((remoteState.muted ? 0 : remoteState.volume || 1) * 100) + '%</div>' +
        '  <input type="range" min="0" max="1" step="0.05" value="' + (remoteState.muted ? 0 : (remoteState.volume ?? 1)) + '" style="width:100%;accent-color:var(--accent);" onchange="sendRemoteCommand(\\'volume\\',{value:Number(this.value)})" />' +
        '</div>' +
        '<div style="margin-top:14px;">' +
        '  <div style="font-size:12px;color:var(--muted);margin-bottom:6px;">PC Video Quality</div>' +
        '  <div style="display:flex;gap:6px;flex-wrap:wrap;">' +
        ['original', '1080p', '720p', '480p', '360p'].map(q => '<button class="btn btn-ghost tv-focus" style="flex:1;min-width:68px;padding:7px 8px;font-size:12px;' + (remoteState.quality === q ? 'border-color:var(--accent);color:var(--accent);' : '') + '" onclick="sendRemoteCommand(\\'quality\\',{value:\\'' + q + '\\'})">' + (q === 'original' ? 'Original' : q) + '</button>').join('') +
        '  </div>' +
        '</div>';
      wrap.appendChild(ctrlCard);
      root.appendChild(wrap);
    }

    function isFav(mediaType, item) {
      const id = String(item.stream_id ?? item.series_id ?? item.id ?? '');
      return (state.favorites[mediaType] || []).some(x => String(x.stream_id ?? x.series_id ?? x.id) === id);
    }

    async function toggleFav(mediaType, item, ev) {
      ev.stopPropagation();
      const res = await fetch('/api/favorites/toggle', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ mediaType, item })
      });
      if (res.ok) {
        const data = await res.json();
        state.favorites = data.favorites;
        if (currentTab === 'browse') runSearch();
        else render();
      }
    }

    function makeCard(mediaType, item, subtitle) {
      const card = document.createElement('div');
      card.className = 'card tv-focus';
      card.tabIndex = 0;
      const thumbUrl = item.stream_icon || item.cover || '';
      const favOn = isFav(mediaType, item);
      card.innerHTML = '<div class="thumb">' +
        (thumbUrl ? '<img loading="lazy" src="' + thumbUrl.replace(/"/g,'') + '" />' : '<span style="color:#64748b">TV</span>') +
        '</div><div class="card-body"><div style="min-width:0"><div class="title"></div><div class="sub"></div></div>' +
        '<div class="card-actions">' +
        '<button class="icon-action cast tv-focus" title="Play on PC">📺</button>' +
        '<button class="icon-action tv-focus ' + (favOn ? 'on' : '') + '">♥</button>' +
        '</div></div>';
      card.querySelector('.title').textContent = item.name || item.title || 'Media';
      card.querySelector('.sub').textContent = subtitle;
      const castBtn = card.querySelector('.cast');
      if (castBtn) {
        castBtn.onclick = (e) => {
          e.stopPropagation();
          sendRemoteCommand('playItem', { mediaType, item });
        };
      }
      card.querySelector('.icon-action:not(.cast)').onclick = (e) => toggleFav(mediaType, item, e);
      card.onclick = () => {
        if (mediaType === 'series') openSeries(item);
        else playMedia(mediaType, item);
      };
      card.onkeydown = (e) => {
        if (e.key === 'Enter' && e.target === card) card.click();
      };
      return card;
    }

    function render() {
      const root = document.getElementById('content');
      root.innerHTML = '';

      if (currentTab === 'fav') {
        const items = [
          ...(state.favorites.live || []).map(x => ({ t:'live', x, s:'Live TV' })),
          ...(state.favorites.vod || []).map(x => ({ t:'vod', x, s:'Movie' })),
          ...(state.favorites.series || []).map(x => ({ t:'series', x, s:'TV Series' }))
        ];
        if (!items.length) {
          root.innerHTML = '<div class="empty">No favorites yet. Tap ♥ on any channel, movie, or series on PC or here!</div>';
          return;
        }
        const grid = document.createElement('div');
        grid.className = 'grid';
        items.forEach(entry => grid.appendChild(makeCard(entry.t, entry.x, entry.s)));
        root.appendChild(grid);
      } else if (currentTab === 'recent') {
        if (!state.history.length) {
          root.innerHTML = '<div class="empty">No recently watched items yet.</div>';
          return;
        }
        const grid = document.createElement('div');
        grid.className = 'grid';
        state.history.forEach(h => {
          const card = document.createElement('div');
          card.className = 'card tv-focus';
          card.tabIndex = 0;
          card.innerHTML = '<div class="thumb">' + (h.poster ? '<img src="' + h.poster.replace(/"/g,'') + '" />' : '<span>▶</span>') +
            '</div><div class="card-body"><div style="min-width:0"><div class="title"></div><div class="sub"></div></div></div>';
          card.querySelector('.title').textContent = h.title;
          const mins = h.progressSec ? Math.floor(h.progressSec/60) + 'm watched' : h.mediaType.toUpperCase();
          card.querySelector('.sub').textContent = mins;
          card.onclick = () => {
            const parts = String(h.key || '').split(':');
            const id = parts[1] || '';
            if (h.mediaType === 'live' || h.mediaType === 'vod' || h.mediaType === 'series') {
              playUrl({ mediaType: h.mediaType, id, title: h.title, ext: h.extension || 'mp4', poster: h.poster || '', start: Math.floor(h.progressSec || 0) });
            }
          };
          card.onkeydown = (e) => { if (e.key === 'Enter') card.click(); };
          grid.appendChild(card);
        });
        root.appendChild(grid);
      } else if (currentTab === 'remote') {
        renderRemote();
      }
    }

    function debouncedSearch() {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(runSearch, 250);
    }

    async function runSearch() {
      const q = document.getElementById('search-input').value.trim();
      const res = await fetch('/api/search?q=' + encodeURIComponent(q));
      const data = await res.json();
      const root = document.getElementById('content');
      root.innerHTML = '';
      const grid = document.createElement('div');
      grid.className = 'grid';
      (data.live || []).forEach(x => grid.appendChild(makeCard('live', x, 'Live TV')));
      (data.vod || []).forEach(x => grid.appendChild(makeCard('vod', x, 'Movie')));
      (data.series || []).forEach(x => grid.appendChild(makeCard('series', x, 'Series')));
      if (!grid.children.length) root.innerHTML = '<div class="empty">No results found.</div>';
      else root.appendChild(grid);
    }

    async function openSeries(series) {
      const root = document.getElementById('content');
      root.innerHTML = '<div class="empty">Loading episodes for ' + (series.name || 'Series') + '...</div>';
      const res = await fetch('/api/series/' + encodeURIComponent(series.series_id));
      const data = await res.json();
      root.innerHTML = '<div style="padding:10px 16px;display:flex;align-items:center;gap:10px;"><button class="btn tv-focus" style="height:34px;" onclick="render()">← Back</button><strong>' + (series.name || '') + '</strong></div>';
      const grid = document.createElement('div');
      grid.className = 'grid';
      const epsMap = data.episodes || {};
      Object.keys(epsMap).sort((a,b)=>Number(a)-Number(b)).forEach(sKey => {
        (epsMap[sKey] || []).forEach(ep => {
          const card = document.createElement('div');
          card.className = 'card tv-focus';
          card.tabIndex = 0;
          card.innerHTML = '<div class="card-body"><div style="min-width:0"><div class="title"></div><div class="sub"></div></div></div>';
          card.querySelector('.title').textContent = 'S' + sKey + 'E' + ep.episode_num + ' • ' + (ep.title || '');
          card.querySelector('.sub').textContent = (ep.container_extension || 'mp4').toUpperCase();
          card.onclick = () => playUrl({ mediaType:'series', id: ep.id, title: series.name + ' S' + sKey + 'E' + ep.episode_num, ext: ep.container_extension || 'mp4', poster: series.cover || '', start: 0 });
          card.onkeydown = (e) => { if (e.key === 'Enter') card.click(); };
          grid.appendChild(card);
        });
      });
      root.appendChild(grid);
    }

    function playMedia(mediaType, item) {
      playUrl({
        mediaType,
        id: item.stream_id,
        title: item.name,
        ext: item.container_extension || (mediaType === 'live' ? 'ts' : 'mp4'),
        poster: item.stream_icon || '',
        directUrl: item.directUrl || '',
        start: 0
      });
    }

    function playUrl(info) {
      currentPlay = info;
      document.getElementById('player-title').textContent = info.title;
      document.getElementById('player-modal').classList.add('open');
      loadVideo();
    }

    function loadVideo() {
      if (!currentPlay) return;
      const video = document.getElementById('video-el');
      if (hls) { hls.destroy(); hls = null; }
      const q = document.getElementById('quality-select').value;
      const src = '/play?mediaType=' + encodeURIComponent(currentPlay.mediaType) +
        '&id=' + encodeURIComponent(currentPlay.id) +
        '&ext=' + encodeURIComponent(currentPlay.ext) +
        '&quality=' + encodeURIComponent(q) +
        '&start=' + encodeURIComponent(currentPlay.start || 0) +
        '&title=' + encodeURIComponent(currentPlay.title || '') +
        '&poster=' + encodeURIComponent(currentPlay.poster || '') +
        (currentPlay.directUrl ? '&directUrl=' + encodeURIComponent(currentPlay.directUrl) : '');
      video.src = src;
      video.play().catch(() => {});
    }

    function reloadWithQuality() {
      const video = document.getElementById('video-el');
      if (currentPlay && currentPlay.mediaType !== 'live' && video.currentTime > 1) {
        currentPlay.start = Math.floor((currentPlay.start || 0) + video.currentTime);
      }
      loadVideo();
    }

    function closePlayer() {
      const video = document.getElementById('video-el');
      video.pause();
      video.removeAttribute('src');
      video.load();
      document.getElementById('player-modal').classList.remove('open');
    }

    // Smart TV D-pad spatial navigation
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'Backspace') {
        if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) return;
        if (document.getElementById('player-modal').classList.contains('open')) {
          e.preventDefault();
          closePlayer();
        }
        return;
      }
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      if (document.activeElement && document.activeElement.tagName === 'INPUT') {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return;
      }
      const focusables = Array.from(document.querySelectorAll('.tv-focus')).filter(el => el.offsetParent !== null);
      if (!focusables.length) return;
      const cur = document.activeElement;
      if (!focusables.includes(cur)) {
        e.preventDefault();
        focusables[0].focus();
        return;
      }
      const cr = cur.getBoundingClientRect();
      const cx = cr.left + cr.width / 2;
      const cy = cr.top + cr.height / 2;
      let best = null;
      let bestDist = Infinity;
      for (const cand of focusables) {
        if (cand === cur) continue;
        const rr = cand.getBoundingClientRect();
        const rx = rr.left + rr.width / 2;
        const ry = rr.top + rr.height / 2;
        const dx = rx - cx;
        const dy = ry - cy;
        if (e.key === 'ArrowRight' && dx <= 8) continue;
        if (e.key === 'ArrowLeft' && dx >= -8) continue;
        if (e.key === 'ArrowDown' && dy <= 8) continue;
        if (e.key === 'ArrowUp' && dy >= -8) continue;
        const primary = (e.key === 'ArrowLeft' || e.key === 'ArrowRight') ? Math.abs(dx) : Math.abs(dy);
        const secondary = (e.key === 'ArrowLeft' || e.key === 'ArrowRight') ? Math.abs(dy) : Math.abs(dx);
        const dist = primary + secondary * 2.2;
        if (dist < bestDist) { bestDist = dist; best = cand; }
      }
      if (best) {
        e.preventDefault();
        best.focus();
        best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });

    loadState();
  </script>
</body>
</html>`;

module.exports = {
  createCompanionServer,
  generateFavoritesM3u,
  getLanIpv4Addresses
};
