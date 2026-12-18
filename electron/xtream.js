const http = require('http');
const https = require('https');
const zlib = require('zlib');

function normalizeServerUrl(rawUrl) {
  let trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('Server URL is required.');
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `http://${trimmed}`;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid Server URL format. Example: http://example.com:8080');
  }

  let pathname = parsed.pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\/(player_api\.php|get\.php|xmltv\.php)$/i, '');
  return `${parsed.origin}${pathname}`;
}

/**
 * Performs an HTTP/HTTPS GET returning raw Buffer, following redirects and allowing self-signed IPTV certs.
 */
function requestUrl(targetUrl, { userAgent = 'VLC/3.0.20 LibVLC/3.0.20', timeoutMs = 25000, maxRedirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(val);
    };

    const doRequest = (urlStr, redirectsLeft) => {
      let parsed;
      try {
        parsed = new URL(urlStr);
      } catch (e) {
        finish(new Error(`Invalid URL: ${urlStr}`));
        return;
      }

      const client = parsed.protocol === 'https:' ? https : http;
      const req = client.request(
        parsed,
        {
          method: 'GET',
          headers: {
            'User-Agent': userAgent,
            'Accept': '*/*',
            'Accept-Encoding': 'gzip, deflate'
          },
          rejectUnauthorized: false,
          timeout: timeoutMs
        },
        (res) => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
            res.resume();
            if (redirectsLeft <= 0) {
              finish(new Error('Too many redirects from server.'));
              return;
            }
            const nextUrl = new URL(res.headers.location, parsed).toString();
            doRequest(nextUrl, redirectsLeft - 1);
            return;
          }

          if (res.statusCode < 200 || res.statusCode >= 300) {
            res.resume();
            finish(new Error(`Server responded with HTTP ${res.statusCode}`));
            return;
          }

          const chunks = [];
          let stream = res;
          const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
          if (encoding === 'gzip') {
            stream = res.pipe(zlib.createGunzip());
          } else if (encoding === 'deflate') {
            stream = res.pipe(zlib.createInflate());
          }

          stream.on('data', (chunk) => chunks.push(chunk));
          stream.on('end', () => finish(null, Buffer.concat(chunks)));
          stream.on('error', (err) => finish(err));
        }
      );

      req.on('timeout', () => {
        req.destroy(new Error('Request timed out while connecting to IPTV server.'));
      });
      req.on('error', (err) => finish(err));
      req.end();
    };

    doRequest(targetUrl, maxRedirects);
  });
}

async function fetchJson(targetUrl, userAgent, timeoutMs = 25000) {
  const buf = await requestUrl(targetUrl, { userAgent, timeoutMs });
  const text = buf.toString('utf8').trim();
  if (!text) {
    throw new Error('Empty response from IPTV server.');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Server did not return valid JSON. Please check the URL and credentials.');
  }
}

function buildXtreamApiUrl(serverUrl, username, password, action = '', extraParams = {}) {
  const base = normalizeServerUrl(serverUrl);
  const url = new URL(`${base}/player_api.php`);
  url.searchParams.set('username', username);
  url.searchParams.set('password', password);
  if (action) {
    url.searchParams.set('action', action);
  }
  for (const [k, v] of Object.entries(extraParams)) {
    if (v !== undefined && v !== null) {
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

async function authenticateXtream({ serverUrl, username, password }, userAgent) {
  const normalizedUrl = normalizeServerUrl(serverUrl);
  const apiUrl = buildXtreamApiUrl(normalizedUrl, username, password);
  const data = await fetchJson(apiUrl, userAgent, 20000);

  const userInfo = data && data.user_info;
  if (!userInfo || (userInfo.auth !== 1 && userInfo.auth !== '1' && userInfo.auth !== true)) {
    const statusMsg = userInfo?.message || userInfo?.status || 'Invalid username or password.';
    throw new Error(`Authentication failed: ${statusMsg}`);
  }

  return {
    normalizedUrl,
    userInfo,
    serverInfo: data.server_info || {}
  };
}

function decodeBase64Safe(str) {
  if (!str || typeof str !== 'string') return '';
  const trimmed = str.trim();
  if (!trimmed) return '';
  // Heuristic: Xtream EPG fields are base64 strings without spaces
  if (/^[A-Za-z0-9+/=]+$/.test(trimmed) && trimmed.length % 4 === 0) {
    try {
      const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
      // Verify decoded text looks like valid readable UTF-8 without replacement chars
      if (decoded && !decoded.includes('\uFFFD')) {
        return decoded;
      }
    } catch {
      // Fall back to original string
    }
  }
  return trimmed;
}

async function fetchXtreamCatalog(playlist, userAgent) {
  const { serverUrl, username, password } = playlist;

  const [
    authRes,
    liveCatRes,
    liveRes,
    vodCatRes,
    vodRes,
    seriesCatRes,
    seriesRes
  ] = await Promise.allSettled([
    authenticateXtream({ serverUrl, username, password }, userAgent),
    fetchJson(buildXtreamApiUrl(serverUrl, username, password, 'get_live_categories'), userAgent, 25000),
    fetchJson(buildXtreamApiUrl(serverUrl, username, password, 'get_live_streams'), userAgent, 45000),
    fetchJson(buildXtreamApiUrl(serverUrl, username, password, 'get_vod_categories'), userAgent, 25000),
    fetchJson(buildXtreamApiUrl(serverUrl, username, password, 'get_vod_streams'), userAgent, 45000),
    fetchJson(buildXtreamApiUrl(serverUrl, username, password, 'get_series_categories'), userAgent, 25000),
    fetchJson(buildXtreamApiUrl(serverUrl, username, password, 'get_series'), userAgent, 45000)
  ]);

  if (authRes.status === 'rejected') {
    throw authRes.reason;
  }

  const asArray = (res) => (res.status === 'fulfilled' && Array.isArray(res.value) ? res.value : []);

  return {
    accountInfo: {
      userInfo: authRes.value.userInfo,
      serverInfo: authRes.value.serverInfo
    },
    liveCategories: asArray(liveCatRes),
    liveStreams: asArray(liveRes),
    vodCategories: asArray(vodCatRes),
    vodStreams: asArray(vodRes),
    seriesCategories: asArray(seriesCatRes),
    seriesList: asArray(seriesRes)
  };
}

async function fetchVodInfo(playlist, vodId, userAgent) {
  const url = buildXtreamApiUrl(playlist.serverUrl, playlist.username, playlist.password, 'get_vod_info', {
    vod_id: vodId
  });
  return fetchJson(url, userAgent, 20000);
}

async function fetchSeriesInfo(playlist, seriesId, userAgent) {
  const url = buildXtreamApiUrl(playlist.serverUrl, playlist.username, playlist.password, 'get_series_info', {
    series_id: seriesId
  });
  return fetchJson(url, userAgent, 25000);
}

async function fetchShortEpg(playlist, streamId, userAgent) {
  const url = buildXtreamApiUrl(playlist.serverUrl, playlist.username, playlist.password, 'get_short_epg', {
    stream_id: streamId,
    limit: 6
  });
  const data = await fetchJson(url, userAgent, 15000);
  const listings = Array.isArray(data?.epg_listings) ? data.epg_listings : [];
  return listings.map((item) => ({
    ...item,
    title: decodeBase64Safe(item.title),
    description: decodeBase64Safe(item.description)
  }));
}

async function fetchSimpleEpg(playlist, streamId, userAgent) {
  try {
    const url = buildXtreamApiUrl(playlist.serverUrl, playlist.username, playlist.password, 'get_simple_data_table', {
      stream_id: streamId
    });
    const data = await fetchJson(url, userAgent, 18000);
    const listings = Array.isArray(data?.epg_listings) ? data.epg_listings : [];
    if (listings.length > 0) {
      return listings.map((item) => ({
        ...item,
        title: decodeBase64Safe(item.title),
        description: decodeBase64Safe(item.description)
      }));
    }
  } catch {
    // Fall back to short EPG
  }
  return fetchShortEpg(playlist, streamId, userAgent);
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num) || 32));
}

function parseXmltvTimestamp(raw) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{2}):?(\d{2}))?/.exec(String(raw || '').trim());
  if (!m) return null;
  const [, yr, mo, dy, hr, mn, sc, tzH, tzM] = m;
  let ms = Date.UTC(Number(yr), Number(mo) - 1, Number(dy), Number(hr), Number(mn), Number(sc));
  if (tzH && tzM) {
    const sign = tzH.startsWith('-') ? -1 : 1;
    const offsetMin = (Math.abs(parseInt(tzH, 10)) * 60 + parseInt(tzM, 10)) * sign;
    ms -= offsetMin * 60 * 1000;
  }
  return ms;
}

function formatSqlDate(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function parseXmltv(xmlText, { nowMs = Date.now(), maxPerChannel = 10 } = {}) {
  const map = {};
  const minMs = nowMs - 6 * 3600 * 1000;
  const maxMs = nowMs + 30 * 3600 * 1000;
  const progRegex = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  let match;

  while ((match = progRegex.exec(xmlText)) !== null) {
    const attrs = match[1];
    const body = match[2];
    const chMatch = /\bchannel="([^"]+)"/i.exec(attrs);
    const startMatch = /\bstart="([^"]+)"/i.exec(attrs);
    const stopMatch = /\bstop="([^"]+)"/i.exec(attrs);
    if (!chMatch || !startMatch) continue;

    const startMs = parseXmltvTimestamp(startMatch[1]);
    const stopMs = stopMatch ? parseXmltvTimestamp(stopMatch[1]) : startMs ? startMs + 3600 * 1000 : null;
    if (!startMs || !stopMs || stopMs < minMs || startMs > maxMs) continue;

    const channelId = decodeXmlEntities(chMatch[1]);
    const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(body);
    const descMatch = /<desc\b[^>]*>([\s\S]*?)<\/desc>/i.exec(body);
    const title = decodeXmlEntities((titleMatch?.[1] || 'Program').replace(/<[^>]+>/g, '').trim());
    const description = decodeXmlEntities((descMatch?.[1] || '').replace(/<[^>]+>/g, '').trim());

    if (!map[channelId]) map[channelId] = [];
    if (map[channelId].length < maxPerChannel) {
      map[channelId].push({
        id: `${channelId}_${startMs}`,
        title,
        description,
        start: formatSqlDate(startMs),
        end: formatSqlDate(stopMs),
        start_timestamp: Math.floor(startMs / 1000),
        stop_timestamp: Math.floor(stopMs / 1000)
      });
    }
  }

  for (const list of Object.values(map)) {
    list.sort((a, b) => Number(a.start_timestamp) - Number(b.start_timestamp));
  }
  return map;
}

async function fetchXmltvEpg(playlist, userAgent) {
  const base = normalizeServerUrl(playlist.serverUrl);
  const url = `${base}/xmltv.php?username=${encodeURIComponent(playlist.username)}&password=${encodeURIComponent(playlist.password)}`;
  const buf = await requestUrl(url, { userAgent, timeoutMs: 45000 });
  return parseXmltv(buf.toString('utf8'));
}

function buildCatchUpUrl(playlist, streamId, startTimestampSec, durationMinutes, liveFormat = 'ts') {
  if (!playlist || playlist.type !== 'xtream' || !playlist.serverUrl) return '';
  const base = normalizeServerUrl(playlist.serverUrl);
  const user = encodeURIComponent(playlist.username);
  const pass = encodeURIComponent(playlist.password);
  const dur = Math.max(5, Math.min(360, Math.round(Number(durationMinutes) || 60)));
  const d = new Date(Number(startTimestampSec) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const startFormatted = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}:${pad(d.getHours())}-${pad(d.getMinutes())}`;
  const ext = liveFormat === 'm3u8' ? 'm3u8' : 'ts';
  return `${base}/timeshift/${user}/${pass}/${dur}/${startFormatted}/${streamId}.${ext}`;
}

function parseM3U(content) {
  const lines = String(content || '').split(/\r?\n/);
  const liveCategoriesMap = new Map();
  const vodCategoriesMap = new Map();
  const liveStreams = [];
  const vodStreams = [];

  let currentMeta = null;
  let seq = 1;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      const attrs = {};
      const attrRegex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
      let match;
      while ((match = attrRegex.exec(line)) !== null) {
        attrs[match[1].toLowerCase()] = match[2];
      }
      const commaIdx = line.lastIndexOf(',');
      const title = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : `Channel ${seq}`;
      currentMeta = {
        name: title || attrs['tvg-name'] || `Channel ${seq}`,
        logo: attrs['tvg-logo'] || '',
        group: attrs['group-title'] || 'General',
        tvgId: attrs['tvg-id'] || ''
      };
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    if (/^https?:\/\//i.test(line)) {
      const meta = currentMeta || { name: `Stream ${seq}`, logo: '', group: 'General', tvgId: '' };
      const lowerUrl = line.toLowerCase();
      const vodExtMatch = lowerUrl.match(/\.(mp4|mkv|avi|mov|wmv|flv|webm)(\?|$)/);
      const isVod = Boolean(vodExtMatch) || lowerUrl.includes('/movie/') || lowerUrl.includes('/series/');

      if (isVod) {
        if (!vodCategoriesMap.has(meta.group)) {
          vodCategoriesMap.set(meta.group, String(vodCategoriesMap.size + 1));
        }
        const catId = vodCategoriesMap.get(meta.group);
        vodStreams.push({
          stream_id: seq,
          name: meta.name,
          stream_icon: meta.logo,
          category_id: catId,
          container_extension: vodExtMatch ? vodExtMatch[1] : 'mp4',
          directUrl: line
        });
      } else {
        if (!liveCategoriesMap.has(meta.group)) {
          liveCategoriesMap.set(meta.group, String(liveCategoriesMap.size + 1));
        }
        const catId = liveCategoriesMap.get(meta.group);
        liveStreams.push({
          stream_id: seq,
          name: meta.name,
          stream_icon: meta.logo,
          category_id: catId,
          epg_channel_id: meta.tvgId,
          directUrl: line
        });
      }
      seq += 1;
      currentMeta = null;
    }
  }

  return {
    accountInfo: { userInfo: { status: 'Active', auth: 1 }, serverInfo: {} },
    liveCategories: Array.from(liveCategoriesMap.entries()).map(([category_name, category_id]) => ({
      category_id,
      category_name
    })),
    liveStreams,
    vodCategories: Array.from(vodCategoriesMap.entries()).map(([category_name, category_id]) => ({
      category_id,
      category_name
    })),
    vodStreams,
    seriesCategories: [],
    seriesList: []
  };
}

async function fetchM3uCatalog(m3uUrl, userAgent) {
  const buf = await requestUrl(m3uUrl, { userAgent, timeoutMs: 45000 });
  return parseM3U(buf.toString('utf8'));
}

function buildStreamUrl(playlist, mediaType, item, liveFormat = 'ts') {
  if (item?.directUrl) {
    return item.directUrl;
  }
  if (!playlist || playlist.type === 'm3u') {
    return item?.directUrl || '';
  }

  const base = normalizeServerUrl(playlist.serverUrl);
  const user = encodeURIComponent(playlist.username);
  const pass = encodeURIComponent(playlist.password);

  if (mediaType === 'live') {
    const ext = liveFormat === 'm3u8' ? 'm3u8' : 'ts';
    return `${base}/live/${user}/${pass}/${item.stream_id}.${ext}`;
  }

  if (mediaType === 'vod') {
    const ext = item.container_extension || 'mp4';
    return `${base}/movie/${user}/${pass}/${item.stream_id}.${ext}`;
  }

  if (mediaType === 'series') {
    const ext = item.container_extension || 'mp4';
    return `${base}/series/${user}/${pass}/${item.id}.${ext}`;
  }

  return '';
}

async function activateSubscriptionKey({ serverUrl, activationKey, desiredUsername = '' }, userAgent) {
  const normalizedUrl = normalizeServerUrl(serverUrl);
  const cleanKey = String(activationKey || '').trim();
  if (!cleanKey) {
    throw new Error('Activation Key is required.');
  }

  const endpoint = `${normalizedUrl}/api/activate-key`;
  const client = endpoint.startsWith('https:') ? https : http;
  const payload = JSON.stringify({
    activationKey: cleanKey,
    desiredUsername: String(desiredUsername || '').trim()
  });

  const data = await new Promise((resolve, reject) => {
    const req = client.request(
      endpoint,
      {
        method: 'POST',
        timeout: 20000,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'User-Agent': userAgent || 'Anubis-Player/1.0'
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed = {};
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            // ignore JSON parse failure on error page
          }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(parsed.error || `Activation failed (HTTP ${res.statusCode})`));
          }
          resolve(parsed);
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Activation request timed out')));
    req.on('error', reject);
    req.write(payload);
    req.end();
  });

  if (!data?.username || !data?.password) {
    throw new Error('Server did not return subscriber credentials.');
  }

  const auth = await authenticateXtream(
    { serverUrl: data.serverUrl || normalizedUrl, username: data.username, password: data.password },
    userAgent
  );

  return {
    serverName: data.serverName || 'Anubis Player Server',
    normalizedUrl: auth.normalizedUrl,
    username: data.username,
    password: data.password,
    userInfo: auth.userInfo,
    serverInfo: auth.serverInfo
  };
}

module.exports = {
  normalizeServerUrl,
  requestUrl,
  authenticateXtream,
  activateSubscriptionKey,
  fetchXtreamCatalog,
  fetchVodInfo,
  fetchSeriesInfo,
  fetchShortEpg,
  fetchSimpleEpg,
  fetchXmltvEpg,
  parseXmltv,
  buildCatchUpUrl,
  fetchM3uCatalog,
  parseM3U,
  buildStreamUrl,
  decodeBase64Safe
};
