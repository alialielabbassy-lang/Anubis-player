const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { getToolStatus, convertSrtToVtt } = require('./ffmpegHelper');

const QUALITY_PRESETS = {
  '1080p': { height: 1080, crf: '22', maxrate: '5000k', bufsize: '10000k', audioBitrate: '192k' },
  '720p': { height: 720, crf: '23', maxrate: '2800k', bufsize: '5600k', audioBitrate: '160k' },
  '480p': { height: 480, crf: '24', maxrate: '1400k', bufsize: '2800k', audioBitrate: '128k' },
  '360p': { height: 360, crf: '26', maxrate: '800k', bufsize: '1600k', audioBitrate: '96k' }
};

const MIME_BY_EXT = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.ts': 'video/mp2t',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.avi': 'video/x-msvideo',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.aac': 'audio/aac',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
}

/**
 * Rewrites relative and absolute URIs inside an HLS m3u8 playlist so every segment and variant
 * goes through the local proxy with the proper base URL and User-Agent.
 */
function rewriteM3u8Manifest(content, finalUrl, proxyOrigin, userAgent) {
  const encodeProxy = (target) => {
    const resolved = new URL(target, finalUrl).toString();
    return `${proxyOrigin}/stream?url=${encodeURIComponent(resolved)}&ua=${encodeURIComponent(userAgent)}`;
  };

  return content
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // Rewrite URI="..." attributes inside tags like #EXT-X-KEY or #EXT-X-MEDIA or #EXT-X-MAP
        return line.replace(/URI="([^"]+)"/g, (_, uri) => {
          try {
            return `URI="${encodeProxy(uri)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        return encodeProxy(trimmed);
      } catch {
        return line;
      }
    })
    .join('\n');
}

function createStreamProxy({ getSettings }) {
  let server = null;
  let port = 0;
  let activeFfmpegProc = null;

  function killActiveTranscode() {
    if (activeFfmpegProc) {
      try {
        activeFfmpegProc.kill('SIGKILL');
      } catch {
        // Ignore if already dead
      }
      activeFfmpegProc = null;
    }
  }

  function handleStreamProxy(req, res, queryUrl, ua, proxyOrigin) {
    let targetUrl;
    try {
      targetUrl = new URL(queryUrl);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Invalid target URL');
      return;
    }

    let activeUpstreamReq = null;
    let clientClosed = false;

    req.on('close', () => {
      clientClosed = true;
      if (activeUpstreamReq) {
        try { activeUpstreamReq.destroy(); } catch {}
      }
    });

    const forwardRequest = (urlObj, redirectsLeft) => {
      if (clientClosed) return;
      const client = urlObj.protocol === 'https:' ? https : http;
      const headers = {
        'User-Agent': ua,
        'Accept': '*/*'
      };
      if (req.headers.range) {
        headers.Range = req.headers.range;
      }

      const upstreamReq = client.request(
        urlObj,
        {
          method: req.method === 'HEAD' ? 'HEAD' : 'GET',
          headers,
          rejectUnauthorized: false,
          timeout: 30000
        },
        (upstreamRes) => {
          if ([301, 302, 303, 307, 308].includes(upstreamRes.statusCode) && upstreamRes.headers.location) {
            upstreamRes.resume();
            if (redirectsLeft <= 0) {
              if (!res.headersSent) {
                res.writeHead(502);
                res.end('Too many redirects');
              }
              return;
            }
            const nextUrl = new URL(upstreamRes.headers.location, urlObj);
            forwardRequest(nextUrl, redirectsLeft - 1);
            return;
          }

          const contentType = String(upstreamRes.headers['content-type'] || '').toLowerCase();
          const isM3u8 =
            contentType.includes('mpegurl') ||
            urlObj.pathname.toLowerCase().endsWith('.m3u8');

          if (isM3u8 && upstreamRes.statusCode >= 200 && upstreamRes.statusCode < 300 && req.method !== 'HEAD') {
            const chunks = [];
            upstreamRes.on('data', (c) => chunks.push(c));
            upstreamRes.on('end', () => {
              if (clientClosed || res.headersSent) return;
              const rawText = Buffer.concat(chunks).toString('utf8');
              const rewritten = rewriteM3u8Manifest(rawText, urlObj.toString(), proxyOrigin, ua);
              res.writeHead(200, {
                'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
                'Cache-Control': 'no-cache'
              });
              res.end(rewritten);
            });
            upstreamRes.on('error', () => {
              if (!res.headersSent) {
                res.writeHead(502);
                res.end('Upstream manifest error');
              }
            });
            return;
          }

          const outHeaders = {
            'access-control-allow-origin': '*',
            'access-control-expose-headers': '*'
          };
          for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
            if (upstreamRes.headers[key]) {
              outHeaders[key] = upstreamRes.headers[key];
            }
          }
          if (!outHeaders['content-type']) {
            const ext = path.extname(urlObj.pathname).toLowerCase();
            if (MIME_BY_EXT[ext]) {
              outHeaders['content-type'] = MIME_BY_EXT[ext];
            }
          }

          outHeaders['accept-ranges'] = 'bytes';
          let statusCode = upstreamRes.statusCode || 200;
          if (statusCode === 200 && outHeaders['content-range']) {
            if (req.headers.range) {
              statusCode = 206;
            } else {
              delete outHeaders['content-range'];
            }
          }

          res.writeHead(statusCode, outHeaders);
          if (req.method === 'HEAD') {
            upstreamRes.resume();
            res.end();
            return;
          }

          upstreamRes.pipe(res);
          upstreamRes.on('error', () => {
            if (!res.writableEnded) res.end();
          });
        }
      );

      activeUpstreamReq = upstreamReq;
      upstreamReq.on('timeout', () => {
        upstreamReq.destroy(new Error('Upstream timeout'));
      });
      upstreamReq.on('error', (err) => {
        if (!clientClosed && !res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'text/plain' });
          res.end(`Proxy error: ${err.message}`);
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      upstreamReq.end();
    };

    forwardRequest(targetUrl, 5);
  }

  function handleTranscode(req, res, params, ua) {
    const targetInput = params.get('url');
    if (!targetInput) {
      res.writeHead(400);
      res.end('Missing url parameter');
      return;
    }

    const settings = getSettings();
    const tools = getToolStatus(settings.ffmpegPath);
    if (!tools.ffmpegPath) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('FFmpeg not found. Configure FFmpeg path in Settings.');
      return;
    }

    const startSec = Math.max(0, parseFloat(params.get('start') || '0') || 0);
    const mode = params.get('mode') === 'h264' ? 'h264' : 'remux';
    const quality = params.get('quality') || 'original';
    const qualityPreset = QUALITY_PRESETS[quality] || null;
    const isLive = params.get('live') === '1';
    const audioIndexRaw = params.get('audioIndex');
    const audioIndex = audioIndexRaw !== null && /^\d+$/.test(audioIndexRaw) ? parseInt(audioIndexRaw, 10) : null;
    const isHttp = /^https?:/i.test(targetInput);

    killActiveTranscode();

    const args = ['-hide_banner', '-loglevel', 'warning'];
    if (isHttp) {
      args.push('-user_agent', ua);
      args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
    }
    if (startSec > 0 && !isLive) {
      args.push('-ss', String(startSec));
    }

    args.push('-i', targetInput);

    if (audioIndex !== null) {
      args.push('-map', '0:v:0', '-map', `0:a:${audioIndex}?`);
    }

    if (qualityPreset) {
      args.push(
        '-vf', `scale=-2:min(ih\\,${qualityPreset.height})`,
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-tune', 'zerolatency',
        '-crf', qualityPreset.crf,
        '-maxrate', qualityPreset.maxrate,
        '-bufsize', qualityPreset.bufsize,
        '-pix_fmt', 'yuv420p'
      );
    } else if (mode === 'h264') {
      args.push('-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-crf', '22', '-pix_fmt', 'yuv420p');
    } else {
      args.push('-c:v', 'copy');
    }

    args.push(
      '-c:a', 'aac',
      '-b:a', qualityPreset ? qualityPreset.audioBitrate : '192k',
      '-ac', '2',
      '-f', 'mp4',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      'pipe:1'
    );

    const child = spawn(tools.ffmpegPath, args, { windowsHide: true });
    activeFfmpegProc = child;

    let headersSent = false;
    let stderrBuf = '';

    child.stderr.on('data', (d) => {
      stderrBuf += d.toString();
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-2000);
    });

    child.stdout.on('data', (chunk) => {
      if (!headersSent) {
        headersSent = true;
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Cache-Control': 'no-store'
        });
      }
      if (!res.writableEnded) {
        const ok = res.write(chunk);
        if (!ok) {
          child.stdout.pause();
          res.once('drain', () => child.stdout.resume());
        }
      }
    });

    child.on('close', (code) => {
      if (activeFfmpegProc === child) {
        activeFfmpegProc = null;
      }
      if (!headersSent && !res.headersSent) {
        const is401 = stderrBuf.includes('401') || stderrBuf.toLowerCase().includes('unauthorized');
        res.writeHead(is401 ? 401 : 500, { 'Content-Type': 'text/plain' });
        res.end(`FFmpeg exited (${code}): ${stderrBuf}`);
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    child.on('error', (err) => {
      if (!headersSent && !res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end(err.message);
      }
    });

    req.on('close', () => {
      try {
        if (!child.killed) child.kill('SIGKILL');
      } catch {}
      if (activeFfmpegProc === child) {
        activeFfmpegProc = null;
      }
    });
  }

  function handleLocalFile(req, res, filePath) {
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('File not found');
      return;
    }

    const stat = fs.statSync(filePath);
    const total = stat.size;
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
    const rangeHeader = req.headers.range;

    if (rangeHeader) {
      const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
      if (match) {
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
        if (start >= total || start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` });
          res.end();
          return;
        }
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': contentType
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
    }

    res.writeHead(200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': total,
      'Content-Type': contentType
    });
    if (req.method !== 'HEAD') {
      fs.createReadStream(filePath).pipe(res);
    } else {
      res.end();
    }
  }

  function handleSubtitle(req, res, params, ua) {
    const filePath = params.get('path');
    const streamUrl = params.get('url');
    const trackRaw = params.get('track') || '0';
    const offsetSec = parseFloat(params.get('offset') || '0') || 0;
    const settings = getSettings();
    const tools = getToolStatus(settings.ffmpegPath);

    if (filePath) {
      if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end('Subtitle file not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      if (ext === '.srt' || ext === '.vtt') {
        const raw = fs.readFileSync(filePath, 'utf8');
        const vtt = convertSrtToVtt(raw, offsetSec);
        res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(vtt);
        return;
      }
    }

    const inputSource = filePath || streamUrl;
    if (!inputSource || !tools.ffmpegPath) {
      res.writeHead(400);
      res.end('Missing subtitle source or FFmpeg unavailable');
      return;
    }

    const trackIdx = /^\d+$/.test(trackRaw) ? trackRaw : '0';
    const args = ['-hide_banner', '-loglevel', 'error'];
    if (/^https?:/i.test(inputSource)) {
      args.push('-user_agent', ua);
    }
    args.push('-i', inputSource);
    if (!filePath) {
      args.push('-map', `0:s:${trackIdx}`);
    }
    args.push('-f', 'webvtt', 'pipe:1');

    const child = spawn(tools.ffmpegPath, args, { windowsHide: true });
    const chunks = [];
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, 20000);

    child.stdout.on('data', (c) => chunks.push(c));
    child.on('error', () => {
      clearTimeout(timer);
      if (!res.headersSent) {
        res.writeHead(500);
        res.end('Subtitle extraction failed');
      }
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (res.headersSent) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (code === 0 && text.trim()) {
        const vtt = offsetSec !== 0 ? convertSrtToVtt(text, offsetSec) : text;
        res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(vtt);
      } else {
        res.writeHead(500);
        res.end('No extractable text subtitles found');
      }
    });
    req.on('close', () => {
      clearTimeout(timer);
      try { child.kill('SIGKILL'); } catch {}
    });
  }

  let activeThumbProc = null;
  const thumbCache = new Map();

  function handleThumbnail(req, res, params, ua) {
    const targetInput = params.get('url');
    const sec = Math.max(0, Math.floor(parseFloat(params.get('t') || '0') || 0));
    if (!targetInput) {
      res.writeHead(400);
      res.end('Missing url');
      return;
    }

    const bucketSec = Math.floor(sec / 2) * 2;
    const cacheKey = `${targetInput}|${bucketSec}`;
    if (thumbCache.has(cacheKey)) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=300' });
      res.end(thumbCache.get(cacheKey));
      return;
    }

    const settings = getSettings();
    const tools = getToolStatus(settings.ffmpegPath);
    if (!tools.ffmpegPath) {
      res.writeHead(404);
      res.end('FFmpeg missing');
      return;
    }

    if (activeThumbProc) {
      try { activeThumbProc.kill('SIGKILL'); } catch {}
      activeThumbProc = null;
    }

    const args = ['-hide_banner', '-loglevel', 'error'];
    if (/^https?:/i.test(targetInput)) {
      args.push('-user_agent', ua);
    }
    args.push('-ss', String(sec), '-i', targetInput, '-vframes', '1', '-vf', 'scale=200:-1', '-q:v', '6', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1');

    const child = spawn(tools.ffmpegPath, args, { windowsHide: true });
    activeThumbProc = child;
    const chunks = [];
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, 6000);

    child.stdout.on('data', (c) => chunks.push(c));
    child.on('close', () => {
      clearTimeout(timer);
      if (activeThumbProc === child) activeThumbProc = null;
      if (res.headersSent) return;
      const buf = Buffer.concat(chunks);
      if (buf.length > 200) {
        if (thumbCache.size > 60) {
          const oldest = thumbCache.keys().next().value;
          if (oldest) thumbCache.delete(oldest);
        }
        thumbCache.set(cacheKey, buf);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=300' });
        res.end(buf);
      } else {
        res.writeHead(404);
        res.end('No frame');
      }
    });
    child.on('error', () => {
      clearTimeout(timer);
      if (!res.headersSent) {
        res.writeHead(500);
        res.end('Thumbnail error');
      }
    });
    req.on('close', () => {
      clearTimeout(timer);
      try { child.kill('SIGKILL'); } catch {}
    });
  }

  function start() {
    return new Promise((resolve, reject) => {
      server = http.createServer((req, res) => {
        setCorsHeaders(res);
        if (req.method === 'OPTIONS') {
          res.writeHead(204);
          res.end();
          return;
        }

        const reqUrl = new URL(req.url, `http://127.0.0.1:${port}`);
        const settings = getSettings();
        const ua = reqUrl.searchParams.get('ua') || settings.userAgent || 'VLC/3.0.20 LibVLC/3.0.20';
        const proxyOrigin = `http://127.0.0.1:${port}`;

        if (reqUrl.pathname === '/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, port }));
          return;
        }

        if (reqUrl.pathname === '/stream') {
          const target = reqUrl.searchParams.get('url');
          if (!target) {
            res.writeHead(400);
            res.end('Missing url');
            return;
          }
          handleStreamProxy(req, res, target, ua, proxyOrigin);
          return;
        }

        if (reqUrl.pathname === '/transcode') {
          handleTranscode(req, res, reqUrl.searchParams, ua);
          return;
        }

        if (reqUrl.pathname === '/local') {
          const filePath = reqUrl.searchParams.get('path');
          handleLocalFile(req, res, filePath);
          return;
        }

        if (reqUrl.pathname === '/subtitle') {
          handleSubtitle(req, res, reqUrl.searchParams, ua);
          return;
        }

        if (reqUrl.pathname === '/thumbnail') {
          handleThumbnail(req, res, reqUrl.searchParams, ua);
          return;
        }

        res.writeHead(404);
        res.end('Not found');
      });

      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        resolve(port);
      });
    });
  }

  function stop() {
    killActiveTranscode();
    if (activeThumbProc) {
      try { activeThumbProc.kill('SIGKILL'); } catch {}
      activeThumbProc = null;
    }
    if (server) {
      server.close();
      server = null;
    }
  }

  return {
    start,
    stop,
    killActiveTranscode,
    getPort: () => port
  };
}

module.exports = { createStreamProxy, rewriteM3u8Manifest };
