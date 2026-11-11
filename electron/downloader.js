const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');
const { getToolStatus } = require('./ffmpegHelper');

function sanitizeFilename(name, fallback = 'video') {
  const cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  return cleaned || fallback;
}

function getUniqueFilePath(dir, baseName, ext) {
  const safeExt = ext.startsWith('.') ? ext : `.${ext}`;
  let candidate = path.join(dir, `${baseName}${safeExt}`);
  let counter = 1;
  while (fs.existsSync(candidate) || fs.existsSync(`${candidate}.part`)) {
    candidate = path.join(dir, `${baseName} (${counter})${safeExt}`);
    counter += 1;
  }
  return candidate;
}

function createDownloadManager({ storage, onUpdate }) {
  let tasks = storage.getDownloads().map((task) => {
    // Any transfer that was active when the app exited becomes paused so the user can resume it.
    if (task.status === 'downloading' || task.status === 'queued') {
      return { ...task, status: 'paused', speedBytesPerSec: 0, etaSeconds: null };
    }
    return task;
  });
  storage.saveDownloads(tasks);

  const activeHandles = new Map(); // id -> { abort: () => void }
  const activeRecordings = new Map(); // id -> { child, timer }
  let lastEmitAt = 0;

  function emit(force = false) {
    const now = Date.now();
    if (!force && now - lastEmitAt < 250) {
      return;
    }
    lastEmitAt = now;
    if (force) {
      storage.saveDownloads(tasks);
    }
    if (onUpdate) {
      onUpdate(tasks.map((t) => ({ ...t })));
    }
  }

  function findTask(id) {
    return tasks.find((t) => t.id === id);
  }

  function ensureDownloadDir(subFolder = '') {
    const settings = storage.getSettings();
    const baseDir = settings.downloadDir;
    storage.ensureDir(baseDir);
    if (!subFolder) return baseDir;

    const segments = subFolder
      .split(/[\\/]+/)
      .map((s) => sanitizeFilename(s, ''))
      .filter(Boolean);
    const fullDir = path.join(baseDir, ...segments);
    storage.ensureDir(fullDir);
    return fullDir;
  }

  function pumpQueue() {
    const settings = storage.getSettings();
    const maxConcurrent = Math.max(1, Number(settings.maxConcurrentDownloads) || 2);
    const activeCount = tasks.filter((t) => t.status === 'downloading').length;
    if (activeCount >= maxConcurrent) return;

    const availableSlots = maxConcurrent - activeCount;
    const queued = tasks.filter((t) => t.status === 'queued').slice(0, availableSlots);
    for (const task of queued) {
      startHttpDownload(task);
    }
  }

  function startHttpDownload(task) {
    const settings = storage.getSettings();
    const userAgent = settings.userAgent || 'VLC/3.0.20 LibVLC/3.0.20';

    task.status = 'downloading';
    task.error = null;
    task.speedBytesPerSec = 0;
    task.etaSeconds = null;

    let existingBytes = 0;
    if (fs.existsSync(task.partPath)) {
      try {
        existingBytes = fs.statSync(task.partPath).size;
      } catch {
        existingBytes = 0;
      }
    }
    task.bytesDownloaded = existingBytes;
    emit(true);

    let aborted = false;
    let currentReq = null;
    let fileStream = null;
    let lastSampleTime = Date.now();
    let lastSampleBytes = existingBytes;

    const cleanupHandle = () => {
      activeHandles.delete(task.id);
      if (fileStream) {
        try { fileStream.end(); } catch {}
        fileStream = null;
      }
    };

    activeHandles.set(task.id, {
      abort: (nextStatus) => {
        aborted = true;
        if (currentReq) {
          try { currentReq.destroy(); } catch {}
        }
        cleanupHandle();
        task.status = nextStatus;
        task.speedBytesPerSec = 0;
        task.etaSeconds = null;
        if (nextStatus === 'cancelled' && fs.existsSync(task.partPath)) {
          try { fs.unlinkSync(task.partPath); } catch {}
        }
        emit(true);
        pumpQueue();
      }
    });

    const requestDownload = (urlStr, redirectsLeft) => {
      if (aborted) return;
      let parsed;
      try {
        parsed = new URL(urlStr);
      } catch {
        task.status = 'failed';
        task.error = 'Invalid download URL';
        cleanupHandle();
        emit(true);
        pumpQueue();
        return;
      }

      const client = parsed.protocol === 'https:' ? https : http;
      const headers = {
        'User-Agent': userAgent,
        'Accept': '*/*'
      };
      if (existingBytes > 0) {
        headers.Range = `bytes=${existingBytes}-`;
      }

      currentReq = client.request(
        parsed,
        {
          method: 'GET',
          headers,
          rejectUnauthorized: false,
          timeout: 30000
        },
        (res) => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
            res.resume();
            if (redirectsLeft <= 0) {
              task.status = 'failed';
              task.error = 'Too many redirects';
              cleanupHandle();
              emit(true);
              pumpQueue();
              return;
            }
            const nextUrl = new URL(res.headers.location, parsed).toString();
            requestDownload(nextUrl, redirectsLeft - 1);
            return;
          }

          if (res.statusCode === 416 && existingBytes > 0) {
            // Range not satisfiable usually means the file was already completely downloaded or server size changed
            res.resume();
            existingBytes = 0;
            requestDownload(urlStr, redirectsLeft);
            return;
          }

          if (res.statusCode < 200 || res.statusCode >= 300) {
            res.resume();
            task.status = 'failed';
            task.error = `HTTP ${res.statusCode}`;
            cleanupHandle();
            emit(true);
            pumpQueue();
            return;
          }

          const isPartial = res.statusCode === 206;
          if (!isPartial) {
            existingBytes = 0;
            task.bytesDownloaded = 0;
            lastSampleBytes = 0;
          }

          const contentLength = parseInt(res.headers['content-length'] || '0', 10);
          if (isPartial && res.headers['content-range']) {
            const m = /\/(\d+)$/.exec(res.headers['content-range']);
            if (m) {
              task.totalBytes = parseInt(m[1], 10);
            } else if (contentLength > 0) {
              task.totalBytes = existingBytes + contentLength;
            }
          } else if (contentLength > 0) {
            task.totalBytes = contentLength;
          }

          storage.ensureDir(path.dirname(task.partPath));
          fileStream = fs.createWriteStream(task.partPath, {
            flags: isPartial ? 'a' : 'w'
          });

          fileStream.on('error', (err) => {
            if (aborted) return;
            task.status = 'failed';
            task.error = `Disk write error: ${err.message}`;
            if (currentReq) {
              try { currentReq.destroy(); } catch {}
            }
            cleanupHandle();
            emit(true);
            pumpQueue();
          });

          res.on('data', (chunk) => {
            if (aborted) return;
            task.bytesDownloaded += chunk.length;
            const now = Date.now();
            const elapsedSec = (now - lastSampleTime) / 1000;
            if (elapsedSec >= 0.5) {
              const delta = task.bytesDownloaded - lastSampleBytes;
              const speed = delta / elapsedSec;
              task.speedBytesPerSec = Math.max(0, Math.round(speed));
              if (task.totalBytes && speed > 0) {
                task.etaSeconds = Math.max(0, Math.round((task.totalBytes - task.bytesDownloaded) / speed));
              }
              lastSampleTime = now;
              lastSampleBytes = task.bytesDownloaded;
            }
            emit(false);
          });

          res.pipe(fileStream);

          fileStream.on('finish', () => {
            if (aborted) return;
            try {
              if (fs.existsSync(task.filePath)) {
                fs.unlinkSync(task.filePath);
              }
              fs.renameSync(task.partPath, task.filePath);
              task.status = 'completed';
              task.speedBytesPerSec = 0;
              task.etaSeconds = 0;
              task.completedAt = Date.now();
              if (!task.totalBytes || task.totalBytes < task.bytesDownloaded) {
                task.totalBytes = task.bytesDownloaded;
              }
            } catch (err) {
              task.status = 'failed';
              task.error = `Finalize failed: ${err.message}`;
            }
            activeHandles.delete(task.id);
            fileStream = null;
            emit(true);
            pumpQueue();
          });

          res.on('error', (err) => {
            if (aborted) return;
            task.status = 'failed';
            task.error = `Stream error: ${err.message}`;
            cleanupHandle();
            emit(true);
            pumpQueue();
          });
        }
      );

      currentReq.on('timeout', () => {
        currentReq.destroy(new Error('Connection timed out'));
      });

      currentReq.on('error', (err) => {
        if (aborted) return;
        task.status = 'failed';
        task.error = err.message;
        cleanupHandle();
        emit(true);
        pumpQueue();
      });

      currentReq.end();
    };

    requestDownload(task.url, 5);
  }

  function cachePosterOffline(taskId, posterUrl) {
    if (!posterUrl || !/^https?:/i.test(posterUrl)) return;
    try {
      const settings = storage.getSettings();
      const posterDir = path.join(settings.downloadDir, '.posters');
      storage.ensureDir(posterDir);
      const extMatch = /\.(png|webp|jpeg|jpg)(?:[?#]|$)/i.exec(posterUrl);
      const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '.jpg';
      const destPath = path.join(posterDir, `${sanitizeFilename(taskId, 'poster')}${ext}`);
      const client = posterUrl.startsWith('https:') ? https : http;
      const req = client.request(
        posterUrl,
        { method: 'GET', headers: { 'User-Agent': settings.userAgent || 'StreamVault-IPTV' }, rejectUnauthorized: false, timeout: 10000 },
        (res) => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            res.resume();
            return;
          }
          const out = fs.createWriteStream(destPath);
          res.pipe(out);
          out.on('finish', () => {
            const t = findTask(taskId);
            if (t) {
              t.localPosterPath = destPath;
              emit(true);
            }
          });
        }
      );
      req.on('error', () => {});
      req.on('timeout', () => req.destroy());
      req.end();
    } catch {
      // Non-critical poster cache
    }
  }

  function enqueueDownload({ title, url, ext = 'mp4', mediaType = 'vod', poster = '', subFolder = '', seriesName = '', seasonNumber = '' }) {
    const dir = ensureDownloadDir(subFolder);
    const safeName = sanitizeFilename(title, 'media');
    const cleanExt = String(ext || 'mp4').replace(/^\./, '') || 'mp4';
    const filePath = getUniqueFilePath(dir, safeName, cleanExt);

    const task = {
      id: `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      title: title || safeName,
      mediaType,
      url,
      poster,
      localPosterPath: '',
      seriesName: seriesName || '',
      seasonNumber: seasonNumber ? String(seasonNumber) : '',
      filePath,
      partPath: `${filePath}.part`,
      status: 'queued',
      bytesDownloaded: 0,
      totalBytes: null,
      speedBytesPerSec: 0,
      etaSeconds: null,
      error: null,
      createdAt: Date.now(),
      completedAt: null
    };

    tasks.unshift(task);
    emit(true);
    cachePosterOffline(task.id, poster);
    pumpQueue();
    return task;
  }

  function enqueueBatch(items) {
    const created = [];
    for (const item of items) {
      created.push(enqueueDownload(item));
    }
    return created;
  }

  function pauseDownload(id) {
    const task = findTask(id);
    if (!task) return;
    if (task.status === 'downloading') {
      const handle = activeHandles.get(id);
      if (handle) handle.abort('paused');
    } else if (task.status === 'queued') {
      task.status = 'paused';
      emit(true);
    }
  }

  function resumeDownload(id) {
    const task = findTask(id);
    if (!task) return;
    if (task.status === 'paused' || task.status === 'failed' || task.status === 'cancelled') {
      task.status = 'queued';
      task.error = null;
      emit(true);
      pumpQueue();
    }
  }

  function cancelDownload(id) {
    const task = findTask(id);
    if (!task) return;
    if (activeRecordings.has(id)) {
      stopRecording(id);
      return;
    }
    const handle = activeHandles.get(id);
    if (handle) {
      handle.abort('cancelled');
      return;
    }
    if (fs.existsSync(task.partPath)) {
      try { fs.unlinkSync(task.partPath); } catch {}
    }
    task.status = 'cancelled';
    task.speedBytesPerSec = 0;
    emit(true);
  }

  function removeDownload(id, deleteLocalFile = false) {
    const task = findTask(id);
    if (!task) return;
    if (activeHandles.has(id)) {
      activeHandles.get(id).abort('cancelled');
    }
    if (activeRecordings.has(id)) {
      stopRecording(id);
    }
    if (fs.existsSync(task.partPath)) {
      try { fs.unlinkSync(task.partPath); } catch {}
    }
    if (deleteLocalFile && task.filePath && fs.existsSync(task.filePath)) {
      try { fs.unlinkSync(task.filePath); } catch {}
    }
    tasks = tasks.filter((t) => t.id !== id);
    emit(true);
  }

  function clearCompleted() {
    tasks = tasks.filter((t) => !['completed', 'cancelled'].includes(t.status));
    emit(true);
  }

  function startRecording({ title, url, poster = '' }) {
    const settings = storage.getSettings();
    const tools = getToolStatus(settings.ffmpegPath);
    if (!tools.ffmpegPath) {
      throw new Error('FFmpeg is required to record Live TV. Check Settings.');
    }

    const dir = ensureDownloadDir('Recordings');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const safeName = sanitizeFilename(`${title || 'Live'} - ${stamp}`, 'recording');
    const filePath = getUniqueFilePath(dir, safeName, 'mp4');

    const task = {
      id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title: `[REC] ${title || 'Live Stream'}`,
      mediaType: 'recording',
      url,
      poster,
      filePath,
      partPath: filePath,
      status: 'downloading',
      bytesDownloaded: 0,
      totalBytes: null,
      speedBytesPerSec: 0,
      etaSeconds: null,
      error: null,
      createdAt: Date.now(),
      completedAt: null
    };

    tasks.unshift(task);

    const args = [
      '-hide_banner',
      '-loglevel', 'error',
      '-user_agent', settings.userAgent || 'VLC/3.0.20 LibVLC/3.0.20',
      '-reconnect', '1',
      '-reconnect_streamed', '1',
      '-reconnect_delay_max', '5',
      '-i', url,
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ac', '2',
      '-movflags', '+faststart',
      '-y',
      filePath
    ];

    const child = spawn(tools.ffmpegPath, args, { windowsHide: true });
    let stderrBuf = '';
    let lastBytes = 0;

    child.stderr.on('data', (d) => {
      stderrBuf += d.toString();
      if (stderrBuf.length > 1000) stderrBuf = stderrBuf.slice(-500);
    });

    const pollTimer = setInterval(() => {
      if (fs.existsSync(filePath)) {
        try {
          const size = fs.statSync(filePath).size;
          task.speedBytesPerSec = Math.max(0, size - lastBytes);
          lastBytes = size;
          task.bytesDownloaded = size;
          emit(false);
        } catch {}
      }
    }, 1000);

    activeRecordings.set(task.id, { child, timer: pollTimer, stopping: false });

    child.on('close', (code) => {
      const rec = activeRecordings.get(task.id);
      clearInterval(pollTimer);
      activeRecordings.delete(task.id);

      const exists = fs.existsSync(filePath);
      const finalSize = exists ? fs.statSync(filePath).size : 0;
      task.bytesDownloaded = finalSize;
      task.totalBytes = finalSize;
      task.speedBytesPerSec = 0;

      if (rec?.stopping || (code === 0 && finalSize > 0)) {
        task.status = finalSize > 0 ? 'completed' : 'failed';
        task.completedAt = Date.now();
        if (finalSize === 0) task.error = 'Recording produced empty file.';
      } else {
        task.status = 'failed';
        task.error = stderrBuf.trim() || `FFmpeg exited with code ${code}`;
      }
      emit(true);
    });

    emit(true);
    return task;
  }

  function stopRecording(id) {
    const rec = activeRecordings.get(id);
    if (!rec) return;
    rec.stopping = true;
    try {
      rec.child.stdin.write('q\n');
    } catch {}
    setTimeout(() => {
      if (activeRecordings.has(id)) {
        try { rec.child.kill('SIGKILL'); } catch {}
      }
    }, 4000);
  }

  function shutdown() {
    for (const handle of activeHandles.values()) {
      handle.abort('paused');
    }
    for (const id of Array.from(activeRecordings.keys())) {
      stopRecording(id);
    }
  }

  return {
    getAll: () => tasks.map((t) => ({ ...t })),
    enqueueDownload,
    enqueueBatch,
    pauseDownload,
    resumeDownload,
    cancelDownload,
    removeDownload,
    clearCompleted,
    startRecording,
    stopRecording,
    shutdown
  };
}

module.exports = {
  createDownloadManager,
  sanitizeFilename,
  getUniqueFilePath
};
