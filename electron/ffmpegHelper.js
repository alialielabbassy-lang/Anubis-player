const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

/**
 * Resolves an executable path from a custom setting, system PATH, or known Windows install directories.
 */
function findExecutable(exeName, customPath = '') {
  if (customPath && fs.existsSync(customPath)) {
    return customPath;
  }

  const probeCmd = process.platform === 'win32' ? 'where' : 'which';
  try {
    const out = execFileSync(probeCmd, [exeName], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const firstLine = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (firstLine && fs.existsSync(firstLine)) {
      return firstLine;
    }
  } catch {
    // Not on PATH; continue checking known locations.
  }

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const candidateDirs = [
      path.join(localAppData, 'Microsoft', 'WinGet', 'Links'),
      'C:\\ffmpeg\\bin',
      'D:\\ffmpeg\\bin',
      'C:\\Program Files\\VideoLAN\\VLC',
      'C:\\Program Files (x86)\\VideoLAN\\VLC',
      'D:\\Program Files\\VideoLAN\\VLC'
    ];

    for (const dir of candidateDirs) {
      const candidate = path.join(dir, exeName);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    // Check WinGet package directory for Gyan.FFmpeg
    const wingetPkgDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(wingetPkgDir)) {
      try {
        const entries = fs.readdirSync(wingetPkgDir);
        for (const entry of entries) {
          if (entry.toLowerCase().includes('ffmpeg')) {
            const pkgPath = path.join(wingetPkgDir, entry);
            const found = findFileRecursive(pkgPath, exeName, 3);
            if (found) return found;
          }
        }
      } catch {
        // Ignore unreadable directories
      }
    }
  }

  return null;
}

function findFileRecursive(dir, targetName, maxDepth) {
  if (maxDepth < 0) return null;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  const lowerTarget = targetName.toLowerCase();
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === lowerTarget) {
      return full;
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const nested = findFileRecursive(path.join(dir, entry.name), targetName, maxDepth - 1);
      if (nested) return nested;
    }
  }
  return null;
}

function getSiblingBinary(baseBinaryPath, siblingName) {
  if (!baseBinaryPath) return null;
  const candidate = path.join(path.dirname(baseBinaryPath), siblingName);
  return fs.existsSync(candidate) ? candidate : null;
}

function getBundledStaticPath(pkgName) {
  try {
    const resolved = require(pkgName);
    const candidate = typeof resolved === 'string' ? resolved : resolved?.path;
    if (!candidate) return null;
    const unpacked = candidate.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
    if (fs.existsSync(unpacked)) return unpacked;
    if (fs.existsSync(candidate)) return candidate;
  } catch {
    // Optional package not installed
  }
  return null;
}

function getToolStatus(customFfmpegPath = '') {
  const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const ffprobeName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
  const ffplayName = process.platform === 'win32' ? 'ffplay.exe' : 'ffplay';
  const vlcName = process.platform === 'win32' ? 'vlc.exe' : 'vlc';

  const ffmpegPath = findExecutable(ffmpegName, customFfmpegPath) || getBundledStaticPath('ffmpeg-static');
  const ffprobePath =
    getSiblingBinary(ffmpegPath, ffprobeName) ||
    findExecutable(ffprobeName) ||
    getBundledStaticPath('ffprobe-static');
  const ffplayPath = getSiblingBinary(ffmpegPath, ffplayName) || findExecutable(ffplayName);
  const vlcPath = findExecutable(vlcName);

  return { ffmpegPath, ffprobePath, ffplayPath, vlcPath };
}

/**
 * Probes media duration in seconds using ffprobe. Returns null if unavailable.
 */
function probeDuration(ffprobePath, streamUrl, userAgent = 'VLC/3.0.20 LibVLC/3.0.20') {
  return new Promise((resolve) => {
    if (!ffprobePath || !streamUrl) {
      resolve(null);
      return;
    }

    const runProbe = (entryKey) =>
      new Promise((resProbe) => {
        const args = [
          '-v', 'error',
          '-analyzeduration', '2500000',
          '-probesize', '2500000',
          '-show_entries', entryKey,
          '-of', 'default=noprint_wrappers=1:nokey=1'
        ];
        if (/^https?:/i.test(streamUrl)) {
          args.unshift('-user_agent', userAgent);
        }
        args.push(streamUrl);

        const child = spawn(ffprobePath, args, { windowsHide: true });
        let stdout = '';
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch {}
          resProbe(null);
        }, 12000);

        child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
        child.on('error', () => {
          clearTimeout(timer);
          resProbe(null);
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code !== 0) {
            resProbe(null);
            return;
          }
          const lines = stdout.split(/\r?\n/).map((l) => parseFloat(l.trim())).filter((n) => Number.isFinite(n) && n > 0);
          resProbe(lines.length > 0 ? Math.max(...lines) : null);
        });
      });

    runProbe('format=duration').then(async (dur) => {
      if (dur && dur > 0) {
        resolve(dur);
        return;
      }
      const streamDur = await runProbe('stream=duration');
      resolve(streamDur);
    });
  });
}

function launchExternalPlayer(playerType, streamUrl, title, userAgent, customFfmpegPath = '') {
  const tools = getToolStatus(customFfmpegPath);
  let binPath = null;
  let args = [];

  if (playerType === 'vlc' && tools.vlcPath) {
    binPath = tools.vlcPath;
    args = [`--http-user-agent=${userAgent}`, `--meta-title=${title || 'StreamVault'}`, streamUrl];
  } else if (tools.ffplayPath) {
    binPath = tools.ffplayPath;
    args = ['-window_title', title || 'StreamVault Player'];
    if (/^https?:/i.test(streamUrl)) {
      args.push('-user_agent', userAgent);
    }
    args.push('-autoexit', streamUrl);
  } else if (tools.vlcPath) {
    binPath = tools.vlcPath;
    args = [`--http-user-agent=${userAgent}`, streamUrl];
  }

  if (!binPath) {
    throw new Error('Neither FFplay nor VLC was found on this PC.');
  }

  const child = spawn(binPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false
  });
  child.unref();
  return { launched: path.basename(binPath) };
}

/**
 * Probes duration, audio streams, and subtitle streams using ffprobe JSON output.
 */
function probeMediaInfo(ffprobePath, streamUrl, userAgent = 'VLC/3.0.20 LibVLC/3.0.20') {
  return new Promise((resolve) => {
    const empty = { duration: null, audioTracks: [], subtitleTracks: [] };
    if (!ffprobePath || !streamUrl) {
      resolve(empty);
      return;
    }

    const args = [
      '-v', 'error',
      '-analyzeduration', '3000000',
      '-probesize', '3000000',
      '-show_format',
      '-show_streams',
      '-of', 'json'
    ];
    if (/^https?:/i.test(streamUrl)) {
      args.unshift('-user_agent', userAgent);
    }
    args.push(streamUrl);

    const child = spawn(ffprobePath, args, { windowsHide: true });
    let stdout = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolve(empty);
    }, 12000);

    child.stdout.on('data', (c) => { stdout += c.toString(); });
    child.on('error', () => {
      clearTimeout(timer);
      resolve(empty);
    });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(stdout || '{}');
        const rawDuration = parseFloat(parsed?.format?.duration || '');
        const streams = Array.isArray(parsed?.streams) ? parsed.streams : [];
        let duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : null;
        if (!duration) {
          for (const st of streams) {
            const sd = parseFloat(st.duration || '');
            if (Number.isFinite(sd) && sd > 0) {
              duration = Math.max(duration || 0, sd);
            }
          }
        }

        const audioTracks = [];
        const subtitleTracks = [];
        let audioIdx = 0;
        let subIdx = 0;
        const imageSubs = new Set(['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'pgssub', 'xsub']);

        for (const st of streams) {
          if (st.codec_type === 'audio') {
            audioTracks.push({
              audioIndex: audioIdx,
              streamIndex: st.index,
              language: st.tags?.language || '',
              title: st.tags?.title || '',
              codec: st.codec_name || 'audio',
              channels: st.channels || 2
            });
            audioIdx += 1;
          } else if (st.codec_type === 'subtitle') {
            subtitleTracks.push({
              subtitleIndex: subIdx,
              streamIndex: st.index,
              language: st.tags?.language || '',
              title: st.tags?.title || '',
              codec: st.codec_name || 'sub',
              isImageBased: imageSubs.has(String(st.codec_name || '').toLowerCase())
            });
            subIdx += 1;
          }
        }

        resolve({ duration, audioTracks, subtitleTracks });
      } catch {
        resolve(empty);
      }
    });
  });
}

function checkStreamHealth(streamUrl, userAgent = 'VLC/3.0.20 LibVLC/3.0.20', timeoutMs = 4500) {
  return new Promise((resolve) => {
    if (!streamUrl) {
      resolve('offline');
      return;
    }
    if (!/^https?:/i.test(streamUrl)) {
      resolve(fs.existsSync(streamUrl) ? 'online' : 'offline');
      return;
    }

    let settled = false;
    const done = (status) => {
      if (settled) return;
      settled = true;
      resolve(status);
    };

    const tryProbe = (urlStr, redirectsLeft) => {
      let parsed;
      try {
        parsed = new URL(urlStr);
      } catch {
        done('offline');
        return;
      }
      const client = parsed.protocol === 'https:' ? https : http;
      const req = client.request(
        parsed,
        {
          method: 'GET',
          headers: { 'User-Agent': userAgent, Accept: '*/*' },
          rejectUnauthorized: false,
          timeout: timeoutMs
        },
        (res) => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
            res.resume();
            tryProbe(new URL(res.headers.location, parsed).toString(), redirectsLeft - 1);
            return;
          }
          res.destroy();
          done(res.statusCode >= 200 && res.statusCode < 400 ? 'online' : 'offline');
        }
      );
      req.on('timeout', () => {
        try { req.destroy(); } catch {}
        done('offline');
      });
      req.on('error', () => done('offline'));
      req.end();
    };

    tryProbe(streamUrl, 3);
  });
}

function parseSubTimestamp(raw) {
  const m = /(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{3})/.exec(String(raw || '').trim());
  if (!m) return null;
  const h = Number(m[1] || 0);
  const mn = Number(m[2]);
  const s = Number(m[3]);
  const ms = Number(m[4]);
  return h * 3600 + mn * 60 + s + ms / 1000;
}

function formatVttTimestamp(sec) {
  const clamped = Math.max(0, sec);
  const totalMs = Math.round(clamped * 1000);
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms, 3)}`;
}

function convertSrtToVtt(rawText, offsetSec = 0) {
  const clean = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = clean.split('\n');
  const out = [];
  const hasHeader = lines[0]?.trim().startsWith('WEBVTT');

  if (!hasHeader) {
    out.push('WEBVTT', '');
  }

  const tsRegex = /^((?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{3})\s*-->\s*((?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{3})(.*)$/;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    // Drop pure numeric SRT cue index lines
    if (/^\d+$/.test(trimmed) && lines[i + 1] && tsRegex.test(lines[i + 1].trim())) {
      continue;
    }
    const m = tsRegex.exec(trimmed);
    if (m) {
      const start = parseSubTimestamp(m[1]);
      const end = parseSubTimestamp(m[2]);
      if (start !== null && end !== null) {
        out.push(`${formatVttTimestamp(start + offsetSec)} --> ${formatVttTimestamp(end + offsetSec)}${m[3] || ''}`);
        continue;
      }
    }
    out.push(line);
  }

  return out.join('\n');
}

module.exports = {
  findExecutable,
  getToolStatus,
  probeDuration,
  probeMediaInfo,
  checkStreamHealth,
  convertSrtToVtt,
  launchExternalPlayer
};
