const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const {
  normalizeServerUrl,
  decodeBase64Safe,
  parseM3U,
  buildStreamUrl,
  authenticateXtream,
  fetchXtreamCatalog,
  fetchShortEpg,
  parseXmltv,
  buildCatchUpUrl
} = require('../electron/xtream');
const { createStorage } = require('../electron/storage');
const { createStreamProxy, rewriteM3u8Manifest } = require('../electron/streamProxy');
const { createDownloadManager, sanitizeFilename } = require('../electron/downloader');
const {
  getToolStatus,
  probeDuration,
  probeMediaInfo,
  checkStreamHealth,
  convertSrtToVtt
} = require('../electron/ffmpegHelper');
const { createCompanionServer, generateFavoritesM3u } = require('../electron/companionServer');
const { normalizeSearchText, isAdultCategoryName } = require('../electron/textUtils');
const { SYNC_FILENAME, syncPlaylistWithCloud } = require('../electron/cloudSync');

async function runTests() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anubis-player-test-'));
  const downloadDir = path.join(tmpDir, 'downloads');
  const dataDir = path.join(tmpDir, 'data');

  let mockServer = null;
  let proxy = null;
  let companion = null;

  try {
    // 1. URL normalization & helpers
    assert.strictEqual(normalizeServerUrl('example.com:8080/'), 'http://example.com:8080');
    assert.strictEqual(
      normalizeServerUrl('https://iptv.myhost.tv:8443/player_api.php'),
      'https://iptv.myhost.tv:8443'
    );
    assert.throws(() => normalizeServerUrl(''), /Server URL is required/);

    const b64Title = Buffer.from('Live Football: Finals', 'utf8').toString('base64');
    assert.strictEqual(decodeBase64Safe(b64Title), 'Live Football: Finals');
    assert.strictEqual(decodeBase64Safe('Plain Title'), 'Plain Title');

    assert.strictEqual(sanitizeFilename('Bad:File*Name?<>|'), 'Bad_File_Name____');

    // 2. M3U parsing
    const sampleM3U = [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="bbc1" tvg-logo="http://img/bbc.png" group-title="UK News",BBC One HD',
      'http://stream.example.com/live/101.ts',
      '#EXTINF:-1 group-title="Action Movies",Sample Movie (2025)',
      'http://stream.example.com/movie/user/pass/900.mkv'
    ].join('\n');

    const parsedM3u = parseM3U(sampleM3U);
    assert.strictEqual(parsedM3u.liveStreams.length, 1);
    assert.strictEqual(parsedM3u.vodStreams.length, 1);
    assert.strictEqual(parsedM3u.liveStreams[0].name, 'BBC One HD');
    assert.strictEqual(parsedM3u.vodStreams[0].container_extension, 'mkv');

    // 3. Stream URL builder
    const pl = { type: 'xtream', serverUrl: 'http://demo.tv:8080/', username: 'u1', password: 'p1' };
    assert.strictEqual(
      buildStreamUrl(pl, 'live', { stream_id: 55 }, 'ts'),
      'http://demo.tv:8080/live/u1/p1/55.ts'
    );
    assert.strictEqual(
      buildStreamUrl(pl, 'live', { stream_id: 55 }, 'm3u8'),
      'http://demo.tv:8080/live/u1/p1/55.m3u8'
    );
    assert.strictEqual(
      buildStreamUrl(pl, 'vod', { stream_id: 77, container_extension: 'mkv' }),
      'http://demo.tv:8080/movie/u1/p1/77.mkv'
    );
    assert.strictEqual(
      buildStreamUrl(pl, 'series', { id: 88, container_extension: 'mp4' }),
      'http://demo.tv:8080/series/u1/p1/88.mp4'
    );

    // 4. Storage CRUD
    const storage = createStorage(dataDir, downloadDir);
    storage.upsertPlaylist({ id: 'p1', name: 'Test List', type: 'xtream', serverUrl: 'http://demo.tv', username: 'u', password: 'p' });
    assert.strictEqual(storage.getPlaylistsState().activePlaylistId, 'p1');
    const favRes = storage.toggleFavorite('p1', 'live', { stream_id: 1, name: 'Ch1' });
    assert.strictEqual(favRes.added, true);
    assert.strictEqual(storage.getFavorites('p1').live.length, 1);

    // 5. M3U8 rewrite helper
    const rawM3u8 = [
      '#EXTM3U',
      '#EXT-X-KEY:METHOD=AES-128,URI="keys/enc.key"',
      '#EXTINF:4.0,',
      'seg_001.ts',
      'https://cdn.other.com/seg_002.ts'
    ].join('\n');
    const rewritten = rewriteM3u8Manifest(
      rawM3u8,
      'http://origin.tv/hls/master.m3u8',
      'http://127.0.0.1:9999',
      'TestUA'
    );
    assert(rewritten.includes('http://127.0.0.1:9999/stream?url=http%3A%2F%2Forigin.tv%2Fhls%2Fkeys%2Fenc.key'));
    assert(rewritten.includes('http://127.0.0.1:9999/stream?url=http%3A%2F%2Forigin.tv%2Fhls%2Fseg_001.ts'));
    assert(rewritten.includes('http://127.0.0.1:9999/stream?url=https%3A%2F%2Fcdn.other.com%2Fseg_002.ts'));

    // 6. Mock HTTP Server for Xtream API, Proxy, Redirect & Resumable Download
    const payloadBuf = Buffer.alloc(1024 * 256);
    for (let i = 0; i < payloadBuf.length; i += 1) {
      payloadBuf[i] = i % 251;
    }

    let seenUserAgent = '';
    mockServer = http.createServer((req, res) => {
      seenUserAgent = req.headers['user-agent'] || '';
      const u = new URL(req.url, 'http://127.0.0.1');

      if (u.pathname === '/player_api.php') {
        const user = u.searchParams.get('username');
        const pass = u.searchParams.get('password');
        const action = u.searchParams.get('action');

        if (user !== 'alice' || pass !== 'secret') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ user_info: { auth: 0, message: 'Bad login' } }));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (!action) {
          res.end(JSON.stringify({ user_info: { auth: 1, status: 'Active', username: 'alice' }, server_info: {} }));
        } else if (action === 'get_live_categories') {
          res.end(JSON.stringify([{ category_id: '1', category_name: 'Sports' }]));
        } else if (action === 'get_live_streams') {
          res.end(JSON.stringify([{ stream_id: 10, name: 'Sports 1', category_id: '1' }]));
        } else if (action === 'get_vod_categories') {
          res.end(JSON.stringify([{ category_id: '2', category_name: 'Action' }]));
        } else if (action === 'get_vod_streams') {
          res.end(JSON.stringify([{ stream_id: 20, name: 'Movie X', category_id: '2', container_extension: 'mp4' }]));
        } else if (action === 'get_series_categories') {
          res.end(JSON.stringify([]));
        } else if (action === 'get_series') {
          res.end(JSON.stringify([]));
        } else if (action === 'get_short_epg') {
          res.end(
            JSON.stringify({
              epg_listings: [{ title: Buffer.from('Match Night', 'utf8').toString('base64') }]
            })
          );
        } else {
          res.end(JSON.stringify([]));
        }
        return;
      }

      if (u.pathname === '/redirect-movie.mp4') {
        res.writeHead(302, { Location: '/movie-file.mp4' });
        res.end();
        return;
      }

      if (u.pathname === '/movie-file.mp4') {
        const range = req.headers.range;
        if (range) {
          const m = /bytes=(\d+)-(\d*)/.exec(range);
          const start = parseInt(m[1], 10);
          const end = m[2] ? parseInt(m[2], 10) : payloadBuf.length - 1;
          res.writeHead(206, {
            'Content-Type': 'video/mp4',
            'Content-Range': `bytes ${start}-${end}/${payloadBuf.length}`,
            'Content-Length': end - start + 1,
            'Accept-Ranges': 'bytes'
          });
          res.end(payloadBuf.subarray(start, end + 1));
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': payloadBuf.length,
          'Accept-Ranges': 'bytes'
        });
        res.end(payloadBuf);
        return;
      }

      if (u.pathname === '/playlist.m3u8') {
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end('#EXTM3U\n#EXTINF:5.0,\nchunk1.ts\n');
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const mockPort = mockServer.address().port;
    const mockBase = `http://127.0.0.1:${mockPort}`;

    // Test Xtream auth + catalog + EPG
    const authRes = await authenticateXtream(
      { serverUrl: mockBase, username: 'alice', password: 'secret' },
      'AnubisPlayerTest/1.0'
    );
    assert.strictEqual(authRes.userInfo.status, 'Active');
    assert.strictEqual(seenUserAgent, 'AnubisPlayerTest/1.0');

    await assert.rejects(
      () => authenticateXtream({ serverUrl: mockBase, username: 'alice', password: 'wrong' }, 'AnubisPlayerTest/1.0'),
      /Authentication failed/
    );

    const catalog = await fetchXtreamCatalog(
      { serverUrl: mockBase, username: 'alice', password: 'secret' },
      'AnubisPlayerTest/1.0'
    );
    assert.strictEqual(catalog.liveStreams.length, 1);
    assert.strictEqual(catalog.vodStreams.length, 1);

    const epg = await fetchShortEpg({ serverUrl: mockBase, username: 'alice', password: 'secret' }, 10, 'AnubisPlayerTest/1.0');
    assert.strictEqual(epg[0].title, 'Match Night');

    // Test streamProxy
    proxy = createStreamProxy({ getSettings: () => storage.getSettings() });
    const proxyPort = await proxy.start();

    const m3u8Res = await fetch(`http://127.0.0.1:${proxyPort}/stream?url=${encodeURIComponent(`${mockBase}/playlist.m3u8`)}`);
    const m3u8Text = await m3u8Res.text();
    assert(m3u8Text.includes(`http://127.0.0.1:${proxyPort}/stream?url=`));

    const rangeRes = await fetch(
      `http://127.0.0.1:${proxyPort}/stream?url=${encodeURIComponent(`${mockBase}/redirect-movie.mp4`)}`,
      { headers: { Range: 'bytes=0-99' } }
    );
    assert.strictEqual(rangeRes.status, 206);
    const rangeSlice = Buffer.from(await rangeRes.arrayBuffer());
    assert(rangeSlice.equals(payloadBuf.subarray(0, 100)));

    // Test Download Manager with 302 redirect & pre-seeded partial resume
    const dlManager = createDownloadManager({ storage });
    const partialFile = path.join(downloadDir, 'Movies', 'Resumed Movie.mp4.part');
    fs.mkdirSync(path.dirname(partialFile), { recursive: true });
    fs.writeFileSync(partialFile, payloadBuf.subarray(0, 4096));

    // Enqueue a paused/resumed style test via fresh download
    const task = dlManager.enqueueDownload({
      title: 'Test Movie',
      url: `${mockBase}/redirect-movie.mp4`,
      ext: 'mp4',
      mediaType: 'vod',
      subFolder: 'Movies'
    });

    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 8000;
      const timer = setInterval(() => {
        const current = dlManager.getAll().find((t) => t.id === task.id);
        if (current && current.status === 'completed') {
          clearInterval(timer);
          resolve();
        } else if (current && current.status === 'failed') {
          clearInterval(timer);
          reject(new Error(`Download failed: ${current.error}`));
        } else if (Date.now() > deadline) {
          clearInterval(timer);
          reject(new Error('Download timed out'));
        }
      }, 50);
    });

    const completedTask = dlManager.getAll().find((t) => t.id === task.id);
    assert.strictEqual(completedTask.status, 'completed');
    assert.strictEqual(completedTask.bytesDownloaded, payloadBuf.length);
    const downloadedBytes = fs.readFileSync(completedTask.filePath);
    assert(downloadedBytes.equals(payloadBuf));

    // Verify local file proxy range serving
    const localRes = await fetch(
      `http://127.0.0.1:${proxyPort}/local?path=${encodeURIComponent(completedTask.filePath)}`,
      { headers: { Range: 'bytes=10-59' } }
    );
    assert.strictEqual(localRes.status, 206);
    const localSlice = Buffer.from(await localRes.arrayBuffer());
    assert(localSlice.equals(payloadBuf.subarray(10, 60)));

    // Check FFmpeg detection, probeDuration, and quality transcoding (720p -> 480p)
    const tools = getToolStatus();
    console.log('Detected tools:', tools);
    assert(tools.ffmpegPath && tools.ffprobePath, 'FFmpeg and FFprobe must be detected');

    const sampleMkv = path.join(tmpDir, 'sample_720p.mkv');
    execFileSync(
      tools.ffmpegPath,
      [
        '-y',
        '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=24:duration=4',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
        '-c:v', 'libx264', '-preset', 'ultrafast',
        '-c:a', 'aac',
        sampleMkv
      ],
      { stdio: 'ignore' }
    );

    const probed = await probeDuration(tools.ffprobePath, sampleMkv);
    assert(probed && probed >= 3.5 && probed <= 4.5, `Expected ~4s probed duration, got ${probed}`);

    const transcodeRes = await fetch(
      `http://127.0.0.1:${proxyPort}/transcode?url=${encodeURIComponent(sampleMkv)}&quality=480p&live=0&start=0`
    );
    assert.strictEqual(transcodeRes.status, 200);
    assert.strictEqual(transcodeRes.headers.get('content-type'), 'video/mp4');
    const transcodedMp4 = path.join(tmpDir, 'out_480p.mp4');
    fs.writeFileSync(transcodedMp4, Buffer.from(await transcodeRes.arrayBuffer()));

    const heightOut = execFileSync(
      tools.ffprobePath,
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=height', '-of', 'csv=p=0', transcodedMp4],
      { encoding: 'utf8' }
    ).trim();
    assert.strictEqual(heightOut, '480', `Expected scaled height 480, got ${heightOut}`);

    // 7. History item removal & cross-device sync folder/JSON merge
    storage.recordHistory('p1', {
      key: 'vod:99',
      mediaType: 'vod',
      title: 'Movie 99',
      extension: 'mp4',
      progressSec: 120,
      durationSec: 1800,
      streamUrl: 'http://demo.tv/movie/u/p/99.mp4'
    });
    storage.recordHistory('p1', {
      key: 'live:1',
      mediaType: 'live',
      title: 'Ch1',
      extension: 'ts',
      streamUrl: 'http://demo.tv/u/p/1.ts'
    });
    assert.strictEqual(storage.getHistory('p1').length, 2);
    const afterRemove = storage.removeHistoryItem('p1', 'live:1');
    assert.strictEqual(afterRemove.length, 1);
    assert.strictEqual(afterRemove[0].key, 'vod:99');

    const exported = storage.exportSyncData('p1');
    assert.strictEqual(exported.syncKey, 'xtream:http://demo.tv|u');
    const merged = storage.applyImportedSyncData('p1', {
      favorites: { live: [{ stream_id: 2, name: 'Ch2' }], vod: [], series: [] },
      history: []
    });
    assert.strictEqual(merged.favorites.live.length, 2);

    const syncFolder = path.join(tmpDir, 'cloud-sync');
    fs.mkdirSync(syncFolder, { recursive: true });
    storage.saveSettings({
      syncFolder,
      companionPort: 18787,
      companionRequirePin: true,
      companionPin: '4321'
    });
    storage.syncWithFolder('p1');
    assert(fs.existsSync(path.join(syncFolder, 'streamvault-sync.json')));

    const storagePc2 = createStorage(path.join(tmpDir, 'data2'), downloadDir);
    storagePc2.upsertPlaylist({
      id: 'pc2_local',
      name: 'Living Room PC',
      type: 'xtream',
      serverUrl: 'http://demo.tv',
      username: 'u',
      password: 'p'
    });
    storagePc2.saveSettings({ syncFolder });
    const syncedPc2 = storagePc2.syncWithFolder('pc2_local');
    assert.strictEqual(syncedPc2.favorites.live.length, 2);
    assert.strictEqual(syncedPc2.history[0].key, 'vod:99');

    // 8. Favorites M3U export + Phone/TV LAN Companion Server
    const plObj = storage.getPlaylistsState().items.find((x) => x.id === 'p1');
    const m3uOut = generateFavoritesM3u(plObj, storage.getFavorites('p1'), 'ts');
    assert(m3uOut.includes('#EXTM3U'));
    assert(m3uOut.includes('Ch1'));

    let favChangedCount = 0;
    const remoteCommands = [];
    companion = createCompanionServer({
      storage,
      getProxyPort: () => proxyPort,
      onFavoritesChanged: () => {
        favChangedCount += 1;
      },
      onRemoteCommand: (cmd) => {
        remoteCommands.push(cmd);
      }
    });
    const cStatus = await companion.start();
    assert.strictEqual(cStatus.enabled, true);
    assert(cStatus.port > 0);
    const cBase = `http://127.0.0.1:${cStatus.port}`;

    const homeRes = await fetch(`${cBase}/`);
    assert.strictEqual(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert(homeHtml.includes('Anubis Player'));

    const lockedRes = await fetch(`${cBase}/api/state`);
    assert.strictEqual(lockedRes.status, 401);

    const authPinRes = await fetch(`${cBase}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '4321' })
    });
    assert.strictEqual(authPinRes.status, 200);
    const setCookie = authPinRes.headers.get('set-cookie') || '';
    assert(setCookie.includes('sv_pin=4321'));

    const m3uHttpRes = await fetch(`${cBase}/favorites.m3u?pin=4321`);
    assert.strictEqual(m3uHttpRes.status, 200);
    const m3uHttpText = await m3uHttpRes.text();
    assert(m3uHttpText.includes('#EXTM3U') && m3uHttpText.includes('Ch2'));

    const toggleRes = await fetch(`${cBase}/api/favorites/toggle?pin=4321`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mediaType: 'vod',
        item: { stream_id: 77, name: 'Companion Movie', container_extension: 'mp4' }
      })
    });
    assert.strictEqual(toggleRes.status, 200);
    const toggleJson = await toggleRes.json();
    assert.strictEqual(toggleJson.added, true);
    assert.strictEqual(storage.getFavorites('p1').vod.length, 1);
    assert.strictEqual(favChangedCount, 1);

    // 9. Companion PWA + auto ?pin= cookie login + Remote Control + Parental normalized search
    const manifestRes = await fetch(`${cBase}/manifest.webmanifest`);
    assert.strictEqual(manifestRes.status, 200);
    const manifestJson = await manifestRes.json();
    assert.strictEqual(manifestJson.display, 'standalone');

    const svgRes = await fetch(`${cBase}/icon.svg`);
    assert.strictEqual(svgRes.status, 200);
    assert((await svgRes.text()).includes('<svg'));

    const swRes = await fetch(`${cBase}/sw.js`);
    assert.strictEqual(swRes.status, 200);

    const autoPinRes = await fetch(`${cBase}/?pin=4321`);
    assert.strictEqual(autoPinRes.status, 200);
    assert((autoPinRes.headers.get('set-cookie') || '').includes('sv_pin=4321'));

    companion.setPcPlaybackState({ playing: true, title: 'Live Test Match', paused: false, volume: 0.75 });
    const remStateRes = await fetch(`${cBase}/api/remote/state?pin=4321`);
    assert.strictEqual(remStateRes.status, 200);
    const remState = await remStateRes.json();
    assert.strictEqual(remState.title, 'Live Test Match');
    assert.strictEqual(remState.playing, true);

    const remCmdRes = await fetch(`${cBase}/api/remote/command?pin=4321`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'togglePlay' })
    });
    assert.strictEqual(remCmdRes.status, 200);
    assert.strictEqual(remoteCommands.length, 1);
    assert.strictEqual(remoteCommands[0].action, 'togglePlay');

    storage.savePlaylistCache('p1', {
      liveCategories: [
        { category_id: '10', category_name: 'Sports' },
        { category_id: '99', category_name: 'XXX 18+' }
      ],
      liveStreams: [
        { stream_id: 1, name: 'قناة الأهلي', category_id: '10' },
        { stream_id: 999, name: 'Adult Stream', category_id: '99' }
      ],
      vodCategories: [],
      vodStreams: [],
      seriesCategories: [],
      seriesList: []
    });
    storage.saveSettings({ parentalEnabled: true, autoHideAdultCategories: true });
    const searchRes = await fetch(`${cBase}/api/search?pin=4321&q=${encodeURIComponent('الاهلي')}`);
    assert.strictEqual(searchRes.status, 200);
    const searchJson = await searchRes.json();
    assert.strictEqual(searchJson.live.length, 1);
    assert.strictEqual(searchJson.live[0].stream_id, 1);
    const blockedSearchRes = await fetch(`${cBase}/api/search?pin=4321&q=adult`);
    const blockedSearchJson = await blockedSearchRes.json();
    assert.strictEqual(blockedSearchJson.live.length, 0);

    assert.strictEqual(companion.stop().enabled, false);
    companion = null;

    // 10. Text normalization, XMLTV EPG parsing & Catch-Up URL builder
    assert.strictEqual(normalizeSearchText('أَحْمَدُ المِصْرِي'), 'احمد المصري');
    assert.strictEqual(normalizeSearchText('Café Crème'), 'cafe creme');
    assert.strictEqual(isAdultCategoryName('VIP 18+ Adult'), true);
    assert.strictEqual(isAdultCategoryName('Arabic Sports'), false);

    const nowTs = Date.now();
    const fmtXmlDate = (ms) => {
      const d = new Date(ms);
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}00 +0000`;
    };
    const sampleXml = `<tv>
      <programme channel="ch.hd" start="${fmtXmlDate(nowTs - 1800000)}" stop="${fmtXmlDate(nowTs + 1800000)}">
        <title>Evening News &amp; Weather</title>
        <desc>Live coverage</desc>
      </programme>
    </tv>`;
    const parsedXmltv = parseXmltv(sampleXml, { nowMs: nowTs });
    assert(parsedXmltv['ch.hd'] && parsedXmltv['ch.hd'].length === 1);
    assert.strictEqual(parsedXmltv['ch.hd'][0].title, 'Evening News & Weather');

    const catchUrl = buildCatchUpUrl(plObj, 42, Math.floor((nowTs - 3600000) / 1000), 60, 'm3u8');
    assert(catchUrl.includes('/timeshift/u/p/60/') && catchUrl.endsWith('/42.m3u8'));

    // 11. Subtitles conversion, /subtitle proxy endpoint, probeMediaInfo & checkStreamHealth
    const sampleSrt = '1\n00:00:01,000 --> 00:00:03,500\nHello World\n';
    const vttOut = convertSrtToVtt(sampleSrt, 2);
    assert(vttOut.startsWith('WEBVTT'));
    assert(vttOut.includes('00:00:03.000 --> 00:00:05.500'));

    const srtFile = path.join(tmpDir, 'test.srt');
    fs.writeFileSync(srtFile, sampleSrt, 'utf8');
    const subProxyRes = await fetch(
      `http://127.0.0.1:${proxyPort}/subtitle?path=${encodeURIComponent(srtFile)}&offset=1`
    );
    assert.strictEqual(subProxyRes.status, 200);
    assert(subProxyRes.headers.get('content-type').includes('text/vtt'));
    const subProxyText = await subProxyRes.text();
    assert(subProxyText.includes('00:00:02.000 --> 00:00:04.500'));

    const mediaInfo = await probeMediaInfo(tools.ffprobePath, sampleMkv);
    assert(mediaInfo.duration >= 3.5);
    assert.strictEqual(mediaInfo.audioTracks.length, 1);

    const transAudioRes = await fetch(
      `http://127.0.0.1:${proxyPort}/transcode?url=${encodeURIComponent(sampleMkv)}&mode=remux&quality=original&audioIndex=0`
    );
    assert.strictEqual(transAudioRes.status, 200);
    await transAudioRes.arrayBuffer();

    assert.strictEqual(await checkStreamHealth(`${mockBase}/redirect-movie.mp4`), 'online');
    assert.strictEqual(await checkStreamHealth('http://127.0.0.1:59999/dead.ts'), 'offline');

    // 12. Watched auto-marking, manual toggleWatched, DVR schedules & GitHub Gist Cloud Sync
    storage.recordHistory('p1', {
      key: 'vod:watch90',
      mediaType: 'vod',
      title: 'Almost Done Movie',
      progressSec: 920,
      durationSec: 1000,
      streamUrl: 'http://demo.tv/movie/u/p/watch90.mp4'
    });
    const histAfter90 = storage.getHistory('p1').find((h) => h.key === 'vod:watch90');
    assert.strictEqual(histAfter90.watched, true);
    const histToggled = storage.toggleWatched('p1', {
      key: 'vod:watch90',
      mediaType: 'vod',
      title: 'Almost Done Movie',
      streamUrl: 'http://demo.tv/movie/u/p/watch90.mp4'
    });
    assert.strictEqual(histToggled.find((h) => h.key === 'vod:watch90').watched, false);

    const dvrList = storage.addDvrSchedule({
      playlistId: 'p1',
      channelId: 1,
      channelName: 'Ch1',
      title: 'Late Show',
      streamUrl: 'http://demo.tv/u/p/1.ts',
      startAt: Date.now() + 60000,
      endAt: Date.now() + 120000
    });
    assert.strictEqual(dvrList.length, 1);
    const dvrAfterDel = storage.deleteDvrSchedule(dvrList[0].id);
    assert.strictEqual(dvrAfterDel.length, 0);

    // GitHub Gist cloud sync with mocked HTTP handler
    const fakeGists = {};
    const mockGithubReq = async (method, apiPath, _token, bodyObj) => {
      if (method === 'POST' && apiPath === '/gists') {
        const id = 'gist_test_123';
        fakeGists[id] = { files: bodyObj.files };
        return { id };
      }
      if (method === 'GET' && apiPath.startsWith('/gists/')) {
        const id = apiPath.split('/').pop();
        return fakeGists[id];
      }
      if (method === 'PATCH' && apiPath.startsWith('/gists/')) {
        const id = apiPath.split('/').pop();
        fakeGists[id] = { files: bodyObj.files };
        return { id };
      }
      throw new Error(`Unexpected request: ${method} ${apiPath}`);
    };

    storage.saveSettings({ cloudSyncToken: 'ghp_mock_token', cloudSyncGistId: '' });
    const syncPush = await syncPlaylistWithCloud(storage, 'p1', mockGithubReq);
    assert.strictEqual(syncPush.gistId, 'gist_test_123');
    assert(fakeGists['gist_test_123']?.files?.[SYNC_FILENAME]?.content);

    storagePc2.saveSettings({ cloudSyncToken: 'ghp_mock_token', cloudSyncGistId: 'gist_test_123' });
    const syncPull = await syncPlaylistWithCloud(storagePc2, 'pc2_local', mockGithubReq);
    assert.strictEqual(syncPull.favorites.vod.length, 1);
    assert.strictEqual(syncPull.favorites.vod[0].name, 'Companion Movie');

    // 13. TMDB metadata helper, Subtitle ZIP/Search, Profiles, Custom Groups, Bundled FFmpeg & /thumbnail
    const { cleanMediaSearchQuery, fetchTmdbDetails } = require('../electron/tmdb');
    const qClean = cleanMediaSearchQuery('Inception.2010.1080p.BluRay.x264-[YTS]');
    assert.strictEqual(qClean.title, 'Inception');
    assert.strictEqual(qClean.year, '2010');

    const tmdbMock = await fetchTmdbDetails('fake-tmdb-key', 'movie', 'Inception (2010)', '', async (apiPath) => {
      if (apiPath.startsWith('/3/search/')) {
        return { results: [{ id: 27205, title: 'Inception' }] };
      }
      return {
        id: 27205,
        title: 'Inception',
        overview: 'Dream heist thriller.',
        backdrop_path: '/bg.jpg',
        poster_path: '/ps.jpg',
        vote_average: 8.8,
        release_date: '2010-07-16',
        genres: [{ name: 'Sci-Fi' }],
        runtime: 148,
        videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'YoHD9XEInc0' }] },
        credits: { cast: [{ name: 'Leonardo DiCaprio', character: 'Cobb', profile_path: '/leo.jpg' }] },
        similar: { results: [{ id: 155, title: 'Interstellar', poster_path: '/int.jpg', release_date: '2014-11-05', vote_average: 8.7 }] }
      };
    });
    assert(tmdbMock && tmdbMock.trailerKey === 'YoHD9XEInc0');
    assert.strictEqual(tmdbMock.cast[0].name, 'Leonardo DiCaprio');

    const { extractFirstSubtitleFromZip, searchOnlineSubtitles, downloadOnlineSubtitle } = require('../electron/subtitles');
    const srtContent = Buffer.from('1\n00:00:01,000 --> 00:00:04,000\nHello World\n', 'utf8');
    const fileName = Buffer.from('test.srt', 'utf8');
    const localHdr = Buffer.alloc(30 + fileName.length);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0, 8);
    localHdr.writeUInt32LE(srtContent.length, 18);
    localHdr.writeUInt32LE(srtContent.length, 22);
    localHdr.writeUInt16LE(fileName.length, 26);
    fileName.copy(localHdr, 30);

    const cdHdr = Buffer.alloc(46 + fileName.length);
    cdHdr.writeUInt32LE(0x02014b50, 0);
    cdHdr.writeUInt16LE(0, 10);
    cdHdr.writeUInt32LE(srtContent.length, 20);
    cdHdr.writeUInt32LE(srtContent.length, 24);
    cdHdr.writeUInt16LE(fileName.length, 28);
    cdHdr.writeUInt32LE(0, 42);
    fileName.copy(cdHdr, 46);

    const cdOffset = localHdr.length + srtContent.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(cdHdr.length, 12);
    eocd.writeUInt32LE(cdOffset, 16);

    const fakeZip = Buffer.concat([localHdr, srtContent, cdHdr, eocd]);
    const extractedSub = extractFirstSubtitleFromZip(fakeZip);
    assert(extractedSub && extractedSub.ext === 'srt' && extractedSub.text.includes('Hello World'));

    const onlineList = await searchOnlineSubtitles({ title: 'Inception', lang: 'en' }, async () =>
      Buffer.from(JSON.stringify([{ IDSubtitleFile: '99', MovieReleaseName: 'Inception.2010', ISO639: 'en', SubDownloadLink: 'https://example.com/sub.zip' }]))
    );
    assert(onlineList.length >= 1 && onlineList[0].language === 'EN');

    const dlSubRes = await downloadOnlineSubtitle({ item: onlineList[0], downloadDir: tmpDir }, async () => fakeZip);
    assert(fs.existsSync(dlSubRes.filePath) && fs.readFileSync(dlSubRes.filePath, 'utf8').includes('Hello World'));

    // Profiles, scoped Favorites & Reorder & Custom Channel Groups
    const stProf = createStorage(path.join(tmpDir, 'profile-storage'));
    stProf.toggleFavorite('pl1', 'live', { stream_id: 101, name: 'Default News' });
    const kidsSettings = stProf.upsertProfile({ name: 'Kids Corner', avatar: '🧸', color: '#10b981', isKids: true });
    const kidsProf = kidsSettings.profiles.find((p) => p.name === 'Kids Corner');
    assert(kidsProf && kidsProf.isKids && kidsProf.avatar === '🧸');
    assert.strictEqual(stProf.getFavorites('pl1').live.length, 0);
    stProf.toggleFavorite('pl1', 'live', { stream_id: 201, name: 'Cartoon Channel' });
    stProf.toggleFavorite('pl1', 'live', { stream_id: 202, name: 'Kids Movie Channel' });
    const reordered = stProf.reorderFavorites('pl1', 'live', [
      { stream_id: 202, name: 'Kids Movie Channel' },
      { stream_id: 201, name: 'Cartoon Channel' }
    ]);
    assert.strictEqual(String(reordered.live[0].stream_id), '202');

    stProf.saveSettings({ activeProfileId: 'default' });
    assert.strictEqual(stProf.getFavorites('pl1').live[0].name, 'Default News');

    const groupsAfterAdd = stProf.saveCustomGroup('pl1', { name: 'Matchday Picks', channelIds: ['10', '20'] });
    assert.strictEqual(groupsAfterAdd.length, 1);
    assert.strictEqual(stProf.saveCustomGroup('pl1', { ...groupsAfterAdd[0], channelIds: ['10'] })[0].channelIds.length, 1);
    assert.strictEqual(stProf.deleteCustomGroup('pl1', groupsAfterAdd[0].id).length, 0);

    // Bundled FFmpeg & FFprobe resolution check
    const bundledTools = getToolStatus('');
    assert(bundledTools.ffmpegPath && fs.existsSync(bundledTools.ffmpegPath), 'Bundled ffmpeg-static should resolve');
    assert(bundledTools.ffprobePath && fs.existsSync(bundledTools.ffprobePath), 'Bundled ffprobe-static should resolve');

    // /thumbnail frame extraction check + Companion series cast & quality controls check
    const thumbRes = await fetch(`http://127.0.0.1:${proxyPort}/thumbnail?url=${encodeURIComponent(sampleMkv)}&t=0`);
    assert.strictEqual(thumbRes.status, 200);
    assert((thumbRes.headers.get('content-type') || '').includes('image/jpeg'));
    const thumbBuf = Buffer.from(await thumbRes.arrayBuffer());
    assert(thumbBuf.length > 100);

    const comp2 = createCompanionServer({ storage, getProxyPort: () => proxyPort });
    const c2Status = await comp2.start();
    try {
      const c2Base = c2Status.urls[0].replace(/\/$/, '');
      const compPageRes = await fetch(`${c2Base}/?pin=${c2Status.pin}`);
      assert.strictEqual(compPageRes.status, 200);
      const compHtml = await compPageRes.text();
      assert(compHtml.includes('PC Video Quality') && compHtml.includes("sendRemoteCommand(\\'quality\\'"), 'Companion Remote should include quality buttons');
      assert(compHtml.includes("sendRemoteCommand('playItem', { mediaType, item })") && compHtml.includes("makeCard('series'"), 'Companion UI should allow Series casting');
      const cmdRes = await fetch(`${c2Base}/api/remote/command?pin=${c2Status.pin}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'quality', value: '720p' })
      });
      assert.strictEqual(cmdRes.status, 200);
      const cmdJson = await cmdRes.json();
      assert.strictEqual(cmdJson.ok, true);
    } finally {
      comp2.stop();
    }

    console.log('ALL TESTS PASSED!');
  } finally {
    if (companion) companion.stop();
    if (proxy) proxy.stop();
    if (mockServer) mockServer.close();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
