const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { cleanMediaSearchQuery } = require('./tmdb');

function httpGetBuffer(urlStr, headers = {}, redirectsLeft = 4, method = 'GET', bodyObj = null) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      reject(new Error('Invalid URL'));
      return;
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const reqHeaders = {
      'User-Agent': headers['User-Agent'] || 'StreamVault-IPTV/1.0',
      'Accept': headers.Accept || '*/*',
      ...headers
    };
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = client.request(
      parsed,
      { method, headers: reqHeaders, rejectUnauthorized: false, timeout: 10000 },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const next = new URL(res.headers.location, parsed).toString();
          httpGetBuffer(next, headers, redirectsLeft - 1, method, bodyObj).then(resolve).catch(reject);
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(buf);
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${buf.toString('utf8').slice(0, 120)}`));
          }
        });
      }
    );

    req.on('timeout', () => req.destroy(new Error('Request timed out')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/**
 * Extracts the first .srt or .vtt file from a standard ZIP buffer using Node built-in zlib.
 */
function extractFirstSubtitleFromZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) return null;

  // Locate End of Central Directory (0x06054b50) to read accurate central directory sizes
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries && cursor + 46 <= buf.length; i += 1) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) break;
    const method = buf.readUInt16LE(cursor + 10);
    const compSize = buf.readUInt32LE(cursor + 20);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const entryName = buf.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    cursor += 46 + nameLen + extraLen + commentLen;

    const lower = entryName.toLowerCase();
    if (!lower.endsWith('.srt') && !lower.endsWith('.vtt')) continue;
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

    const lfNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lfExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lfNameLen + lfExtraLen;
    const compressedSlice = buf.subarray(dataStart, dataStart + compSize);

    const ext = lower.endsWith('.vtt') ? 'vtt' : 'srt';
    if (method === 0) {
      return { name: path.basename(entryName), ext, text: compressedSlice.toString('utf8') };
    }
    if (method === 8) {
      const inflated = zlib.inflateRawSync(compressedSlice);
      return { name: path.basename(entryName), ext, text: inflated.toString('utf8') };
    }
  }
  return null;
}

async function searchOnlineSubtitles({ title, lang = 'all', apiKey = '' } = {}, fetchFn = httpGetBuffer) {
  const { title: cleanTitle, year } = cleanMediaSearchQuery(title);
  if (!cleanTitle) return [];

  const results = [];
  const cleanKey = String(apiKey || '').trim();
  const langsParam = lang && lang !== 'all' ? lang : 'en,ar';

  // 1. Official OpenSubtitles v1 REST API when user provides an API key
  if (cleanKey) {
    try {
      const url = `https://api.opensubtitles.com/api/v1/subtitles?query=${encodeURIComponent(
        cleanTitle
      )}${year ? `&year=${year}` : ''}&languages=${encodeURIComponent(langsParam)}`;
      const buf = await fetchFn(url, {
        'Api-Key': cleanKey,
        'User-Agent': 'StreamVaultIPTV v1.0',
        'Accept': 'application/json'
      });
      const data = JSON.parse(buf.toString('utf8'));
      for (const entry of (data?.data || []).slice(0, 15)) {
        const attr = entry.attributes || {};
        const file = attr.files?.[0];
        if (!file?.file_id) continue;
        results.push({
          id: `os_${entry.id}`,
          title: attr.release || attr.feature_details?.title || cleanTitle,
          language: String(attr.language || 'en').toUpperCase(),
          downloads: Number(attr.download_count || 0),
          format: 'srt',
          source: 'OpenSubtitles',
          fileId: file.file_id
        });
      }
    } catch {
      // Fall through to free public providers
    }
  }

  // 2. Public OpenSubtitles Legacy REST Search (no API key needed when reachable)
  if (results.length === 0) {
    try {
      const qSeg = encodeURIComponent(cleanTitle.toLowerCase());
      const subLang = lang === 'ar' ? 'ara' : lang === 'en' ? 'eng' : '';
      const url = `https://rest.opensubtitles.org/search${subLang ? `/sublanguageid-${subLang}` : ''}/query-${qSeg}`;
      const buf = await fetchFn(url, {
        'User-Agent': 'TemporaryUserAgent',
        'Accept': 'application/json'
      });
      const arr = JSON.parse(buf.toString('utf8'));
      if (Array.isArray(arr)) {
        for (const item of arr.slice(0, 18)) {
          if (!item?.SubDownloadLink) continue;
          const dlLink = String(item.SubDownloadLink).replace(/\.gz$/, '');
          results.push({
            id: `osleg_${item.IDSubtitleFile || results.length}`,
            title: item.MovieReleaseName || item.MovieName || cleanTitle,
            language: String(item.ISO639 || item.LanguageName || 'EN').toUpperCase(),
            downloads: Number(item.SubDownloadsCnt || 0),
            format: String(item.SubFormat || 'srt').toLowerCase(),
            source: 'OpenSubtitles',
            downloadUrl: item.SubDownloadLink,
            plainDownloadUrl: dlLink
          });
        }
      }
    } catch {
      // Ignore if blocked/rate-limited
    }
  }

  // 3. YIFY Subtitles HTML fallback for English / Arabic movie subtitles
  if (results.length === 0) {
    try {
      const slug = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const searchBuf = await fetchFn(`https://yifysubtitles.ch/search?q=${encodeURIComponent(slug)}`, {
        'User-Agent': 'Mozilla/5.0'
      });
      const html = searchBuf.toString('utf8');
      const m = /href="(\/movie-imdb\/tt\d+)"/i.exec(html);
      if (m) {
        const pageBuf = await fetchFn(`https://yifysubtitles.ch${m[1]}`, { 'User-Agent': 'Mozilla/5.0' });
        const pageHtml = pageBuf.toString('utf8');
        const rowRegex = /<span class="sub-lang">([^<]+)<\/span>[\s\S]*?href="(\/subtitles\/[^"]+)"/gi;
        let rm;
        while ((rm = rowRegex.exec(pageHtml)) !== null && results.length < 15) {
          const langName = rm[1].trim();
          const subSlug = rm[2].trim();
          const code = langName.toLowerCase().startsWith('arab') ? 'AR' : langName.slice(0, 2).toUpperCase();
          if (lang && lang !== 'all' && !code.toLowerCase().startsWith(lang.toLowerCase())) continue;
          results.push({
            id: `yify_${results.length}`,
            title: `${cleanTitle} (${langName})`,
            language: code,
            downloads: 100 - results.length,
            format: 'srt',
            source: 'YIFY',
            downloadUrl: `https://yifysubtitles.ch${subSlug.replace('/subtitles/', '/subtitle/')}.zip`
          });
        }
      }
    } catch {
      // Ignore network failure
    }
  }

  return results;
}

async function downloadOnlineSubtitle({ item, downloadDir, apiKey = '' }, fetchFn = httpGetBuffer) {
  if (!item || !downloadDir) throw new Error('Missing subtitle item or downloadDir');
  const subDir = path.join(downloadDir, '.subtitles');
  if (!fs.existsSync(subDir)) {
    fs.mkdirSync(subDir, { recursive: true });
  }

  let downloadUrl = item.downloadUrl || '';
  if (item.fileId && apiKey) {
    const dlMetaBuf = await fetchFn(
      'https://api.opensubtitles.com/api/v1/download',
      {
        'Api-Key': String(apiKey).trim(),
        'User-Agent': 'StreamVaultIPTV v1.0',
        'Accept': 'application/json'
      },
      3,
      'POST',
      { file_id: item.fileId }
    );
    const meta = JSON.parse(dlMetaBuf.toString('utf8'));
    downloadUrl = meta?.link || '';
  }

  if (!downloadUrl) {
    throw new Error('No subtitle download link returned by provider.');
  }

  const rawBuf = await fetchFn(downloadUrl, { 'User-Agent': 'TemporaryUserAgent' });
  let subText = '';
  let ext = item.format === 'vtt' ? 'vtt' : 'srt';

  if (rawBuf.length >= 2 && rawBuf[0] === 0x50 && rawBuf[1] === 0x4b) {
    const extracted = extractFirstSubtitleFromZip(rawBuf);
    if (!extracted) throw new Error('ZIP archive did not contain an .srt or .vtt file');
    subText = extracted.text;
    ext = extracted.ext;
  } else if (rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b) {
    subText = zlib.gunzipSync(rawBuf).toString('utf8');
  } else {
    subText = rawBuf.toString('utf8');
  }

  const safeTitle = String(item.title || 'subtitle')
    .replace(/[^a-zA-Z0-9\u0600-\u06ff._-]+/g, '_')
    .slice(0, 60);
  const outPath = path.join(subDir, `${safeTitle}_${Date.now()}.${ext}`);
  fs.writeFileSync(outPath, subText, 'utf8');
  return { filePath: outPath, format: ext };
}

module.exports = {
  extractFirstSubtitleFromZip,
  searchOnlineSubtitles,
  downloadOnlineSubtitle
};
