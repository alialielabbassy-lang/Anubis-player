# Anubis Player (PC Desktop Edition)

Free, open-source Windows Desktop IPTV Player built with **Electron**, **React**, **TypeScript**, `mpegts.js`, `hls.js`, and bundled **FFmpeg / FFprobe** (`ffmpeg-static` & `ffprobe-static`).

## Key Features

- **Home Spotlight & Discovery**
  - Hero spotlight, **Continue Watching** shelf with resume timestamps, **Live Sports & Matches Radar** (powered by XMLTV EPG), and **Recently Added Movies & Series**
- **Multiple User Profiles & Kids Mode**
  - Profile switcher in the title bar with per-profile Favorites, Watch History, Custom Channel Groups, and PIN-enforced Kids lock
- **Playlists & Login**
  - Xtream Codes login with **Playlist Name**, **Server URL**, **Username**, and **Password**
  - M3U / M3U8 URL and local `.m3u` file import
  - Save, switch, refresh, search, and edit multiple playlists
- **Smart Video Player & Audio Enhancements**
  - Smart multi-engine playback (`mpegts.js` for live `.ts`, `hls.js` for `.m3u8`, native HTML5, plus local FFmpeg **Remux** and **H.264** transcoding with accurate **FFprobe** media duration)
  - Live **Video Quality** selector (`Original`, `1080p`, `720p`, `480p`, `360p`)
  - **200% Volume Booster** and **5-Band Web Audio Equalizer** (`Flat`, `Cinema`, `Dialogue`, `Sports`, `Night`)
  - **In-Player Channel & EPG HUD** (`L` key), **Keyboard Numeric Zap** (`0–9` + `Enter`), **`+85s` Skip Intro**, **Sleep Timer** (`15m`, `30m`, `60m`, End of Video/Ep with audio fade-out), **Seekbar Thumbnail Previews**, and **Instant PNG Snapshots**
  - **Online Subtitle Finder** (OpenSubtitles lookup & download), local `.srt` / `.vtt` tracks, embedded FFmpeg subtitle extraction, and custom subtitle styling
  - **2×2 Multi-View** for watching up to 4 live channels simultaneously
  - **Windows Taskbar Media Controls** (`Play/Pause`, `Previous`, `Next`)
- **Live TV, Movies & Series**
  - XMLTV EPG program guide (Now / Next) & Catch-Up playback
  - Custom Channel Groups and Drag-and-Drop Favorites reordering
  - Optional **TMDB Rich Metadata** (backdrops, overview, cast strip, similar titles) & YouTube Trailer modal
- **Offline Library, Downloads & Live DVR Recording**
  - Built-in download manager for Movies and Series Episodes (including **Download Entire Season** batch queue) with Pause / Resume / Retry / Speed / ETA
  - Live TV channel DVR recording to `.mp4`
  - Organized Offline Library (`Movies` grid + collapsible `Series → Season` tree + locally cached artwork)
- **Cloud Sync & Phone / TV Companion**
  - Optional **GitHub Gist Cloud Sync** (manual & background auto-sync) for sharing Favorites and Watch History across devices
  - Built-in **Phone & TV LAN Companion** web app with QR code pairing, Favorites sync, Live/VOD/Series casting, and Remote Control (including PC Video Quality controls)

---

## Getting Started (Development)

### Prerequisites
- **Node.js 20+** (`npm` included)
- Windows 10 / 11 (FFmpeg & FFprobe binaries are bundled automatically via `ffmpeg-static` and `ffprobe-static`)

### Install & Run

```powershell
git clone https://github.com/alialielabbassy-lang/Anubis-player.git
cd Anubis-player
npm install
npm start
```

Or double-click `Launch IPTV Player.bat` on Windows after running `npm install`.

### Run Tests & Smoke Check

```powershell
npm run build
npm test
.\node_modules\.bin\electron.cmd . --smoke-test
```

### Build Windows Installer & Portable `.exe`

```powershell
npm run dist
```

Generated executables appear in `release/`:
- `Anubis Player Setup 1.0.2.exe` (NSIS Installer)
- `Anubis Player 1.0.2.exe` (Portable Single-File `.exe`)

---

## Publishing to GitHub (Free)

This repository includes `.gitignore`, an MIT `LICENSE`, and a GitHub Actions workflow (`.github/workflows/ci-and-release.yml`) that runs tests on every push and builds Windows installers for each version tag. Configure trusted signing secrets to sign the installers; without a certificate, Smart App Control may block them.

The public repository is [Anubis-player](https://github.com/alialielabbassy-lang/Anubis-player). To publish a GitHub Release with downloadable `.exe` installers built automatically in the cloud:
   ```powershell
   git tag v1.0.2
   git push origin v1.0.2
   ```

### Smart App Control / Windows code signing

To sign Windows releases, store a trusted PFX certificate as a base64-encoded GitHub Actions secret named `WIN_CSC_LINK`, and its password as `WIN_CSC_KEY_PASSWORD`. Add both under **Settings → Secrets and variables → Actions**. Never commit the certificate or send its private key in chat. Without these secrets, releases are unsigned and Smart App Control may block them.

---

## Project Structure

- `electron/` — Electron main process, preload bridge, XTream/M3U parser, local stream proxy (`/stream`, `/transcode`, `/thumbnail`, `/subtitle`, `/local`), FFmpeg/FFprobe resolver, download manager, Phone/TV companion server, GitHub Gist cloud sync, TMDB & subtitle helpers
- `src/` — React + TypeScript renderer UI (`HomeView`, `LiveTvView`, `MoviesView`, `SeriesView`, `FavoritesView`, `DownloadsView`, `PlayerOverlay`, `MultiViewOverlay`, `SyncModal`, `SettingsView`, `LoginModal`)
- `test/` — Automated backend, proxy, sync, companion, storage, subtitle, and bundler test suite
- `.github/workflows/` — GitHub Actions CI & tag-triggered Windows release packaging

## License

Licensed under the [MIT License](LICENSE).
