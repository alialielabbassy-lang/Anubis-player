import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import {
  ArrowLeft,
  AudioLines,
  Camera,
  Captions,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  List,
  Maximize,
  Minimize,
  Minus,
  Moon,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  Search,
  SkipForward,
  SlidersHorizontal,
  Square,
  Tv,
  Upload,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import {
  AudioTrackInfo,
  DownloadTask,
  EngineMode,
  OnlineSubtitleItem,
  PlaybackTarget,
  SubtitleTrackInfo,
  VideoQuality,
  formatDuration
} from '../types/iptv';

type EqPresetKey = 'flat' | 'cinema' | 'dialogue' | 'sports' | 'night';
const EQ_FREQS = [60, 230, 910, 3600, 12000];
const EQ_PRESETS: Record<EqPresetKey, { label: string; gains: number[] }> = {
  flat: { label: 'Flat', gains: [0, 0, 0, 0, 0] },
  cinema: { label: 'Cinema', gains: [4, 2, -1, 2, 3] },
  dialogue: { label: 'Dialogue', gains: [-2, 0, 5, 5, 2] },
  sports: { label: 'Sports', gains: [3, 2, 1, 3, 4] },
  night: { label: 'Night', gains: [-2, 0, 4, 2, -3] }
};

interface HlsLevelOption {
  index: number;
  label: string;
  height: number;
  bitrate: number;
}

interface HlsTrackOption {
  index: number;
  label: string;
  lang: string;
}

interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

function parseVttTimestampSec(raw: string): number | null {
  const m = /(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{3})/.exec(raw.trim());
  if (!m) return null;
  return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

function parseVttText(vttText: string): SubtitleCue[] {
  const lines = vttText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const cues: SubtitleCue[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line.includes('-->')) continue;
    const [left, rightPart] = line.split('-->');
    const right = (rightPart || '').trim().split(/\s+/)[0];
    const start = parseVttTimestampSec(left);
    const end = parseVttTimestampSec(right);
    if (start === null || end === null) continue;
    const textLines: string[] = [];
    i += 1;
    while (i < lines.length && lines[i].trim() !== '') {
      textLines.push(lines[i].replace(/<[^>]+>/g, ''));
      i += 1;
    }
    if (textLines.length > 0) {
      cues.push({ start, end, text: textLines.join('\n') });
    }
  }
  return cues;
}

const QUALITY_OPTIONS: Array<{ value: VideoQuality; label: string; hint: string }> = [
  { value: 'original', label: 'Original', hint: 'Source quality' },
  { value: '1080p', label: '1080p', hint: 'Full HD' },
  { value: '720p', label: '720p', hint: 'HD' },
  { value: '480p', label: '480p', hint: 'SD' },
  { value: '360p', label: '360p', hint: 'Data saver' }
];

interface PlayerOverlayProps {
  target: PlaybackTarget;
  proxyPort: number;
  defaultEngine: EngineMode;
  defaultQuality?: VideoQuality;
  activeRecordings: DownloadTask[];
  onClose: () => void;
  onZapChannel?: (direction: -1 | 1) => void;
  onToggleRecord?: (title: string, streamUrl: string, poster?: string) => void;
  onDownloadCurrent?: (target: PlaybackTarget) => void;
  onSaveProgress?: (key: string, progressSec: number, durationSec: number) => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const PlayerOverlay: React.FC<PlayerOverlayProps> = ({
  target,
  proxyPort,
  defaultEngine,
  defaultQuality = 'original',
  activeRecordings,
  onClose,
  onZapChannel,
  onToggleRecord,
  onDownloadCurrent,
  onSaveProgress,
  onNotify
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const mpegtsRef = useRef<mpegts.Player | null>(null);
  const autoFallbackTriedRef = useRef(false);
  const hideTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const userPausedRef = useRef(false);

  const [engine, setEngine] = useState<EngineMode>(defaultEngine);
  const [quality, setQuality] = useState<VideoQuality>(defaultQuality);
  const [hlsLevels, setHlsLevels] = useState<HlsLevelOption[]>([]);
  const [activeHlsLevel, setActiveHlsLevel] = useState<number>(-1);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [showAudioMenu, setShowAudioMenu] = useState(false);
  const [showSubMenu, setShowSubMenu] = useState(false);
  const [showSleepMenu, setShowSleepMenu] = useState(false);
  const [showChannelHud, setShowChannelHud] = useState(false);
  const [hudSearch, setHudSearch] = useState('');
  const [hudFilter, setHudFilter] = useState<string>('all');
  const [videoResolution, setVideoResolution] = useState<string>('');

  const [eqPreset, setEqPreset] = useState<EqPresetKey>('flat');
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const eqFiltersRef = useRef<BiquadFilterNode[]>([]);
  const gainNodeRef = useRef<GainNode | null>(null);

  const [sleepMode, setSleepMode] = useState<'off' | '15' | '30' | '60' | 'end'>('off');
  const sleepModeRef = useRef(sleepMode);
  sleepModeRef.current = sleepMode;
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [introSkipped, setIntroSkipped] = useState(false);
  const [thumbTime, setThumbTime] = useState<number | null>(null);
  const [numZapBuffer, setNumZapBuffer] = useState('');
  const numZapTimerRef = useRef<number | null>(null);

  const [onlineSubQuery, setOnlineSubQuery] = useState('');
  const [onlineSubLang, setOnlineSubLang] = useState<'all' | 'en' | 'ar'>('all');
  const [onlineSubResults, setOnlineSubResults] = useState<OnlineSubtitleItem[]>([]);
  const [searchingOnlineSub, setSearchingOnlineSub] = useState(false);

  const [probedAudioTracks, setProbedAudioTracks] = useState<AudioTrackInfo[]>([]);
  const [selectedAudioIndex, setSelectedAudioIndex] = useState<number | null>(null);
  const [hlsAudioTracks, setHlsAudioTracks] = useState<HlsTrackOption[]>([]);
  const [activeHlsAudio, setActiveHlsAudio] = useState<number>(0);

  const [probedSubtitleTracks, setProbedSubtitleTracks] = useState<SubtitleTrackInfo[]>([]);
  const [hlsSubtitleTracks, setHlsSubtitleTracks] = useState<HlsTrackOption[]>([]);
  const [activeHlsSub, setActiveHlsSub] = useState<number>(-1);
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [activeSubtitleLabel, setActiveSubtitleLabel] = useState<string>('Off');
  const [subtitleSize, setSubtitleSize] = useState<'small' | 'normal' | 'large'>('normal');
  const [subtitleOffsetSec, setSubtitleOffsetSec] = useState<number>(0);

  const [seekOffset, setSeekOffset] = useState<number>(target.startAtSec || 0);
  const [probedDuration, setProbedDuration] = useState<number>(target.durationSec || 0);
  const [currentTime, setCurrentTime] = useState<number>(target.startAtSec || 0);
  const [duration, setDuration] = useState<number>(target.durationSec || 0);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reconnectTick, setReconnectTick] = useState(0);
  const [reconnectBanner, setReconnectBanner] = useState('');

  const [hoverSeek, setHoverSeek] = useState<{ time: number; pct: number } | null>(null);
  const [nextDismissed, setNextDismissed] = useState(false);

  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [objectFit, setObjectFit] = useState<'contain' | 'cover' | 'fill'>('contain');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [uiVisible, setUiVisible] = useState(true);
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    window.iptvAPI.windowIsMaximized().then(setIsMaximized).catch(() => {});
    const unsub = window.iptvAPI.onWindowMaximizedChange(setIsMaximized);
    return unsub;
  }, []);

  const handleToggleMaximize = useCallback(async () => {
    try {
      const next = await window.iptvAPI.windowMaximizeToggle();
      setIsMaximized(next);
    } catch {}
  }, []);

  const handleRetry = useCallback(() => {
    setErrorMsg(null);
    setBuffering(true);
    setReconnectBanner('Retrying stream...');
    autoFallbackTriedRef.current = false;
    setReconnectTick((t) => t + 1);
  }, []);

  const isLive = target.mediaType === 'live';
  const lowerUrl = target.streamUrl.toLowerCase();
  const ext = (target.extension || '').toLowerCase();
  const needsTranscodeInAuto =
    engine === 'auto' &&
    (ext === 'mkv' || ext === 'avi' || ext === 'wmv' || ext === 'flv' || lowerUrl.endsWith('.mkv') || lowerUrl.endsWith('.avi'));
  const needsQualityTranscode = quality !== 'original';
  const needsAudioTranscode = selectedAudioIndex !== null && hlsAudioTracks.length <= 1;
  const isFfmpegEngine =
    engine === 'remux' || engine === 'h264' || needsTranscodeInAuto || needsQualityTranscode || needsAudioTranscode;

  const knownDuration = Math.max(Number(target.durationSec) || 0, probedDuration || 0);
  const knownDurationRef = useRef(knownDuration);
  knownDurationRef.current = knownDuration;

  const closeAllMenus = useCallback(() => {
    setShowQualityMenu(false);
    setShowAudioMenu(false);
    setShowSubMenu(false);
    setShowSleepMenu(false);
  }, []);

  const destroyPlayers = useCallback(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (mpegtsRef.current) {
      try {
        mpegtsRef.current.pause();
        mpegtsRef.current.unload();
        mpegtsRef.current.detachMediaElement();
        mpegtsRef.current.destroy();
      } catch {}
      mpegtsRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.removeAttribute('src');
      videoRef.current.load();
    }
    window.iptvAPI.killTranscode().catch(() => {});
  }, []);

  // Reset per target change
  useEffect(() => {
    let cancelled = false;
    autoFallbackTriedRef.current = false;
    reconnectAttemptsRef.current = 0;
    userPausedRef.current = false;
    setEngine(defaultEngine);
    setQuality(defaultQuality);
    setHlsLevels([]);
    setActiveHlsLevel(-1);
    setHlsAudioTracks([]);
    setActiveHlsAudio(0);
    setHlsSubtitleTracks([]);
    setActiveHlsSub(-1);
    setProbedAudioTracks([]);
    setSelectedAudioIndex(null);
    setProbedSubtitleTracks([]);
    setSubtitleCues([]);
    setActiveSubtitleLabel('Off');
    setSubtitleOffsetSec(0);
    setNextDismissed(false);
    setReconnectBanner('');
    closeAllMenus();
    setVideoResolution('');

    const initialDur = Number(target.durationSec) || 0;
    setSeekOffset(target.startAtSec || 0);
    setCurrentTime(target.startAtSec || 0);
    setProbedDuration(initialDur);
    setDuration(initialDur);
    setErrorMsg(null);
    setBuffering(true);

    if (!isLive) {
      window.iptvAPI
        .probeMediaInfo(target.streamUrl)
        .then((info) => {
          if (cancelled || !info) return;
          if (info.duration && info.duration > 0) {
            setProbedDuration(info.duration);
            setDuration((prev) => (info.duration! > prev || !Number.isFinite(prev) ? info.duration! : prev));
          }
          setProbedAudioTracks(info.audioTracks || []);
          setProbedSubtitleTracks(info.subtitleTracks || []);
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [target, defaultEngine, defaultQuality, isLive, closeAllMenus]);

  // Main media loader effect
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !proxyPort) return;

    destroyPlayers();
    setErrorMsg(null);
    setBuffering(true);
    setVideoResolution('');

    const proxyBase = `http://127.0.0.1:${proxyPort}`;

    const triggerFailure = (reason: string) => {
      if (isLive && reconnectAttemptsRef.current < 3) {
        reconnectAttemptsRef.current += 1;
        setReconnectBanner(`Stream interrupted. Reconnecting live feed (${reconnectAttemptsRef.current}/3)...`);
        window.setTimeout(() => {
          setReconnectTick((n) => n + 1);
        }, 1800);
        return;
      }
      if (!autoFallbackTriedRef.current && engine === 'auto') {
        autoFallbackTriedRef.current = true;
        onNotify(`Switching to FFmpeg compatibility mode (${reason})`, 'info');
        setEngine('remux');
      } else {
        setBuffering(false);
        setReconnectBanner('');
        setErrorMsg(reason);
      }
    };

    if (isFfmpegEngine) {
      const modeParam = quality !== 'original' || engine === 'h264' ? 'h264' : 'remux';
      const audioParam = selectedAudioIndex !== null ? `&audioIndex=${selectedAudioIndex}` : '';
      const transcodeUrl = `${proxyBase}/transcode?url=${encodeURIComponent(
        target.streamUrl
      )}&mode=${modeParam}&quality=${encodeURIComponent(quality)}&live=${isLive ? 1 : 0}&start=${Math.floor(
        seekOffset
      )}${audioParam}`;
      video.src = transcodeUrl;
      video.play().catch(() => {});
      return;
    }

    if (target.isLocalFile) {
      video.src = `${proxyBase}/local?path=${encodeURIComponent(target.streamUrl)}`;
      if (seekOffset > 0) {
        const applyLocalStart = () => {
          video.currentTime = seekOffset;
        };
        video.addEventListener('loadedmetadata', applyLocalStart, { once: true });
      }
      video.play().catch(() => {});
      return;
    }

    const proxiedUrl = `${proxyBase}/stream?url=${encodeURIComponent(target.streamUrl)}`;
    const isHls = ext === 'm3u8' || lowerUrl.includes('.m3u8');
    const isMpegTs = isLive && !isHls && (ext === 'ts' || lowerUrl.endsWith('.ts') || !lowerUrl.includes('.mp4'));

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: isLive
      });
      hlsRef.current = hls;
      hls.loadSource(proxiedUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
        if (Array.isArray(data.levels) && data.levels.length > 1) {
          const parsedLevels: HlsLevelOption[] = data.levels.map((lvl, index) => ({
            index,
            height: lvl.height || 0,
            bitrate: lvl.bitrate || 0,
            label: lvl.height ? `${lvl.height}p` : `${Math.round((lvl.bitrate || 0) / 1000)} kbps`
          }));
          setHlsLevels(parsedLevels);
          setActiveHlsLevel(-1);
        } else {
          setHlsLevels([]);
        }
        if (!isLive && seekOffset > 0) {
          video.currentTime = seekOffset;
        }
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_, data) => {
        const tracks = (data.audioTracks || []).map((t, index) => ({
          index,
          label: t.name || t.lang || `Audio ${index + 1}`,
          lang: t.lang || ''
        }));
        setHlsAudioTracks(tracks);
        setActiveHlsAudio(hls.audioTrack);
      });
      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_, data) => {
        const tracks = (data.subtitleTracks || []).map((t, index) => ({
          index,
          label: t.name || t.lang || `Subtitle ${index + 1}`,
          lang: t.lang || ''
        }));
        setHlsSubtitleTracks(tracks);
        setActiveHlsSub(hls.subtitleTrack);
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) {
          triggerFailure(`HLS stream error (${data.details})`);
        }
      });
      return;
    }

    if (isMpegTs && mpegts.isSupported()) {
      const player = mpegts.createPlayer(
        {
          type: 'mpegts',
          isLive: true,
          url: proxiedUrl
        },
        {
          enableWorker: true,
          liveBufferLatencyChasing: true,
          liveBufferLatencyMaxLatency: 3.0,
          liveBufferLatencyMinRemain: 0.6
        }
      );
      mpegtsRef.current = player;
      player.attachMediaElement(video);
      player.load();
      Promise.resolve(player.play()).catch(() => {});
      player.on(mpegts.Events.ERROR, (errType, errDetail) => {
        triggerFailure(`MPEG-TS error (${errType}: ${errDetail})`);
      });
      return;
    }

    // Native HTML5 video via proxy
    video.src = proxiedUrl;
    if (!isLive && seekOffset > 0) {
      const applyStart = () => {
        video.currentTime = seekOffset;
      };
      video.addEventListener('loadedmetadata', applyStart, { once: true });
    }
    video.play().catch(() => {});

    return () => {
      destroyPlayers();
    };
  }, [
    target,
    engine,
    quality,
    seekOffset,
    selectedAudioIndex,
    reconnectTick,
    proxyPort,
    isLive,
    isFfmpegEngine,
    ext,
    lowerUrl,
    destroyPlayers,
    onNotify
  ]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      destroyPlayers();
      window.iptvAPI.sendRemoteStatus({ active: false });
    };
  }, [destroyPlayers]);

  // Progress & Playback event wiring
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const updateResolution = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setVideoResolution(`${video.videoWidth}×${video.videoHeight}`);
      }
    };

    const syncDurationAndTime = () => {
      const effectiveTime = isFfmpegEngine ? seekOffset + video.currentTime : video.currentTime;
      setCurrentTime(effectiveTime);

      const vDur = video.duration;
      const known = knownDurationRef.current;

      if (isFfmpegEngine) {
        // Fragmented MP4 pipes report buffered length as video.duration; never overwrite real episode duration with it.
        if (known > 0) {
          setDuration(known);
        } else if (Number.isFinite(vDur) && vDur > 0) {
          setDuration((prev) => Math.max(prev, seekOffset + vDur));
        }
      } else if (Number.isFinite(vDur) && vDur > 0) {
        setDuration(known > vDur + 15 ? known : vDur);
      } else if (known > 0) {
        setDuration(known);
      }
    };

    const onPlay = () => {
      userPausedRef.current = false;
      setPlaying(true);
      setBuffering(false);
    };
    const onPause = () => setPlaying(false);
    const onWaiting = () => setBuffering(true);
    const onPlaying = () => {
      reconnectAttemptsRef.current = 0;
      setReconnectBanner('');
      setBuffering(false);
      setErrorMsg(null);
      updateResolution();
    };
    const onLoadedMetadata = () => {
      updateResolution();
      syncDurationAndTime();
    };
    const onEnded = () => {
      if (!isLive) {
        const finalDur = Math.max(knownDurationRef.current, video.duration || 0, currentTime);
        if (onSaveProgress && finalDur > 10) {
          onSaveProgress(target.key, finalDur, finalDur);
        }
        if (sleepModeRef.current === 'end') {
          setSleepMode('off');
          setSleepRemainingSec(null);
          onNotify('Sleep timer completed at end of video.', 'info');
          window.setTimeout(() => onClose(), 200);
          return;
        }
        if (target.onPlayNextEpisode && !nextDismissed) {
          target.onPlayNextEpisode();
        }
      }
    };
    const onError = () => {
      if (isLive && reconnectAttemptsRef.current < 3) {
        reconnectAttemptsRef.current += 1;
        setReconnectBanner(`Stream interrupted. Reconnecting live feed (${reconnectAttemptsRef.current}/3)...`);
        window.setTimeout(() => {
          setReconnectTick((n) => n + 1);
        }, 1800);
        return;
      }
      if (!autoFallbackTriedRef.current && engine === 'auto') {
        autoFallbackTriedRef.current = true;
        onNotify('Native codec unsupported; auto-switching to FFmpeg Remux...', 'info');
        setEngine('remux');
      } else {
        setBuffering(false);
        setReconnectBanner('');
        setErrorMsg('Stream playback failed. Try switching Engine to "H.264" or open in External Player.');
      }
    };

    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('resize', updateResolution);
    video.addEventListener('timeupdate', syncDurationAndTime);
    video.addEventListener('durationchange', syncDurationAndTime);
    video.addEventListener('ended', onEnded);
    video.addEventListener('error', onError);

    return () => {
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('resize', updateResolution);
      video.removeEventListener('timeupdate', syncDurationAndTime);
      video.removeEventListener('durationchange', syncDurationAndTime);
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('error', onError);
    };
  }, [engine, isFfmpegEngine, isLive, seekOffset, onNotify, onSaveProgress, target, nextDismissed, currentTime]);

  // Save watch history progress periodically
  useEffect(() => {
    if (!onSaveProgress || isLive) return;
    const timer = window.setInterval(() => {
      if (currentTime > 5) {
        onSaveProgress(target.key, currentTime, duration);
      }
    }, 8000);
    return () => window.clearInterval(timer);
  }, [onSaveProgress, isLive, target.key, currentTime, duration]);

  const handleClose = useCallback(() => {
    if (onSaveProgress && !isLive && currentTime > 5) {
      onSaveProgress(target.key, currentTime, duration);
    }
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    destroyPlayers();
    onClose();
  }, [onSaveProgress, isLive, currentTime, duration, target.key, destroyPlayers, onClose]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, []);

  const seekTo = useCallback(
    (newSeconds: number) => {
      if (isLive) return;
      const maxDur = Math.max(duration, knownDurationRef.current);
      const clamped = Math.max(0, maxDur > 0 ? Math.min(newSeconds, maxDur) : newSeconds);
      if (isFfmpegEngine) {
        setSeekOffset(clamped);
        setCurrentTime(clamped);
      } else if (videoRef.current) {
        videoRef.current.currentTime = clamped;
        setCurrentTime(clamped);
      }
    },
    [isLive, duration, isFfmpegEngine]
  );

  const handleSelectQuality = useCallback(
    (nextQuality: VideoQuality) => {
      setShowQualityMenu(false);
      if (nextQuality === quality) return;
      if (!isLive && currentTime > 1) {
        setSeekOffset(Math.floor(currentTime));
      }
      setQuality(nextQuality);
      onNotify(
        nextQuality === 'original' ? 'Switched quality to Original' : `Changing video quality to ${nextQuality}...`,
        'info'
      );
    },
    [quality, isLive, currentTime, onNotify]
  );

  const handleSelectHlsLevel = useCallback(
    (levelIdx: number, label: string) => {
      setShowQualityMenu(false);
      setActiveHlsLevel(levelIdx);
      if (hlsRef.current) {
        hlsRef.current.currentLevel = levelIdx;
        onNotify(`HLS quality set to ${label}`, 'info');
      }
    },
    [onNotify]
  );

  const handleSelectProbedAudio = useCallback(
    (audioIdx: number | null, label: string) => {
      setShowAudioMenu(false);
      if (!isLive && currentTime > 1) {
        setSeekOffset(Math.floor(currentTime));
      }
      setSelectedAudioIndex(audioIdx);
      onNotify(`Audio track: ${label}`, 'info');
    },
    [isLive, currentTime, onNotify]
  );

  const handleSelectHlsAudio = useCallback(
    (idx: number, label: string) => {
      setShowAudioMenu(false);
      setActiveHlsAudio(idx);
      if (hlsRef.current) {
        hlsRef.current.audioTrack = idx;
        onNotify(`Audio track: ${label}`, 'info');
      }
    },
    [onNotify]
  );

  const loadVttSubtitleFromProxy = useCallback(
    async (subtitleEndpointUrl: string, label: string) => {
      setShowSubMenu(false);
      try {
        onNotify(`Loading subtitles (${label})...`, 'info');
        const res = await fetch(subtitleEndpointUrl);
        if (!res.ok) throw new Error('Subtitle track could not be loaded.');
        const vtt = await res.text();
        const cues = parseVttText(vtt);
        setSubtitleCues(cues);
        setActiveSubtitleLabel(label);
        if (hlsRef.current) hlsRef.current.subtitleTrack = -1;
        onNotify(`Subtitles loaded (${cues.length} lines)`, 'success');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Unable to load subtitle track', 'error');
      }
    },
    [onNotify]
  );

  const handlePickExternalSubtitle = useCallback(async () => {
    const filePath = await window.iptvAPI.pickSubtitleFile();
    if (!filePath || !proxyPort) return;
    const baseName = filePath.split(/[\\/]/).pop() || 'External File';
    await loadVttSubtitleFromProxy(
      `http://127.0.0.1:${proxyPort}/subtitle?path=${encodeURIComponent(filePath)}`,
      baseName
    );
  }, [proxyPort, loadVttSubtitleFromProxy]);

  const handleSelectHlsSubtitle = useCallback(
    (idx: number, label: string) => {
      setShowSubMenu(false);
      setSubtitleCues([]);
      setActiveHlsSub(idx);
      setActiveSubtitleLabel(idx < 0 ? 'Off' : label);
      if (hlsRef.current) {
        hlsRef.current.subtitleTrack = idx;
        hlsRef.current.subtitleDisplay = idx >= 0;
      }
    },
    []
  );

  const handleClearSubtitles = useCallback(() => {
    setShowSubMenu(false);
    setSubtitleCues([]);
    setActiveHlsSub(-1);
    setActiveSubtitleLabel('Off');
    if (hlsRef.current) {
      hlsRef.current.subtitleTrack = -1;
      hlsRef.current.subtitleDisplay = false;
    }
  }, []);

  const applyAudioPipeline = useCallback((nextVol: number, preset: EqPresetKey, isMuted: boolean) => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = isMuted;
    video.volume = isMuted ? 0 : Math.min(1, nextVol);

    if (nextVol > 1 || preset !== 'flat' || audioSourceRef.current) {
      try {
        if (!audioCtxRef.current) {
          const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (Ctx) audioCtxRef.current = new Ctx();
        }
        const ctx = audioCtxRef.current;
        if (ctx && !audioSourceRef.current) {
          const source = ctx.createMediaElementSource(video);
          const filters = EQ_FREQS.map((freq, idx) => {
            const f = ctx.createBiquadFilter();
            f.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
            f.frequency.value = freq;
            f.Q.value = 1.0;
            return f;
          });
          const gain = ctx.createGain();
          let node: AudioNode = source;
          filters.forEach((f) => {
            node.connect(f);
            node = f;
          });
          node.connect(gain);
          gain.connect(ctx.destination);
          audioSourceRef.current = source;
          eqFiltersRef.current = filters;
          gainNodeRef.current = gain;
        }
        if (audioCtxRef.current?.state === 'suspended') {
          audioCtxRef.current.resume().catch(() => {});
        }
        const gains = EQ_PRESETS[preset].gains;
        eqFiltersRef.current.forEach((f, idx) => {
          f.gain.value = gains[idx] ?? 0;
        });
        if (gainNodeRef.current) {
          gainNodeRef.current.gain.value = isMuted ? 0 : nextVol;
          // Keep native video gain at 1.0 when Web Audio GainNode multiplies so 1.5x stays accurate
          if (!isMuted && nextVol > 1) video.volume = 1;
        }
      } catch {
        // Fallback smoothly to native <video> volume
      }
    }
  }, []);

  const handleVolumeChange = useCallback(
    (val: number) => {
      const clamped = Math.max(0, Math.min(2, Number(val.toFixed(2))));
      setVolume(clamped);
      const isMuted = clamped === 0;
      setMuted(isMuted);
      applyAudioPipeline(clamped, eqPreset, isMuted);
    },
    [applyAudioPipeline, eqPreset]
  );

  const handleSelectEqPreset = useCallback(
    (preset: EqPresetKey) => {
      setEqPreset(preset);
      applyAudioPipeline(volume, preset, muted);
      onNotify(`Audio EQ: ${EQ_PRESETS[preset].label}`, 'info');
    },
    [applyAudioPipeline, volume, muted, onNotify]
  );

  useEffect(() => {
    setIntroSkipped(false);
    setOnlineSubResults([]);
    setOnlineSubQuery(target.title.split('—')[0].trim());
  }, [target.key, target.title]);

  useEffect(() => {
    if (!hoverSeek || isLive || !proxyPort) {
      setThumbTime(null);
      return;
    }
    const bucket = Math.floor(hoverSeek.time / 5) * 5;
    const t = window.setTimeout(() => {
      setThumbTime(bucket);
    }, 130);
    return () => window.clearTimeout(t);
  }, [hoverSeek, isLive, proxyPort]);

  const handleSelectSleepTimer = useCallback(
    (mode: 'off' | '15' | '30' | '60' | 'end') => {
      setShowSleepMenu(false);
      setSleepMode(mode);
      if (mode === 'off') {
        setSleepRemainingSec(null);
        applyAudioPipeline(volume, eqPreset, muted);
        onNotify('Sleep timer cancelled', 'info');
      } else if (mode === 'end') {
        setSleepRemainingSec(null);
        onNotify('Sleep timer set: pause at end of video', 'info');
      } else {
        const mins = Number(mode);
        setSleepRemainingSec(mins * 60);
        onNotify(`Sleep timer started for ${mins} minutes`, 'success');
      }
    },
    [applyAudioPipeline, volume, eqPreset, muted, onNotify]
  );

  useEffect(() => {
    if (sleepRemainingSec === null) return;
    if (sleepRemainingSec <= 0) {
      setSleepMode('off');
      setSleepRemainingSec(null);
      if (videoRef.current && !videoRef.current.paused) {
        videoRef.current.pause();
      }
      onNotify('Sleep timer ended — playback paused.', 'info');
      handleClose();
      return;
    }
    const timer = window.setTimeout(() => {
      const next = sleepRemainingSec - 1;
      if (next <= 3 && next > 0) {
        applyAudioPipeline(Math.max(0.05, volume * (next / 3)), eqPreset, muted);
      }
      setSleepRemainingSec(next);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [sleepRemainingSec, applyAudioPipeline, volume, eqPreset, muted, onNotify, handleClose]);

  const handleScreenshot = useCallback(async () => {
    const video = videoRef.current;
    let dataUrl: string | undefined;
    if (video && video.videoWidth > 0 && video.videoHeight > 0) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          dataUrl = canvas.toDataURL('image/png');
        }
      } catch {
        dataUrl = undefined;
      }
    }
    try {
      const res = await window.iptvAPI.saveScreenshot({
        dataUrl,
        streamUrl: target.streamUrl,
        currentTime,
        title: target.title
      });
      const base = res.filePath.split(/[\\/]/).pop() || 'snapshot.png';
      onNotify(`Screenshot saved: ${base}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Screenshot failed', 'error');
    }
  }, [target.streamUrl, target.title, currentTime, onNotify]);

  const handleSearchOnlineSubs = useCallback(async () => {
    const q = (onlineSubQuery || target.title).trim();
    if (!q) return;
    setSearchingOnlineSub(true);
    try {
      const list = await window.iptvAPI.searchOnlineSubtitles({ title: q, lang: onlineSubLang });
      setOnlineSubResults(list || []);
      if (!list?.length) {
        onNotify('No matching online subtitles found for that title.', 'info');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Online subtitle search failed', 'error');
    } finally {
      setSearchingOnlineSub(false);
    }
  }, [onlineSubQuery, onlineSubLang, target.title, onNotify]);

  const handleDownloadOnlineSub = useCallback(
    async (item: OnlineSubtitleItem) => {
      if (!proxyPort) return;
      try {
        onNotify(`Downloading ${item.language} subtitle...`, 'info');
        const { filePath } = await window.iptvAPI.downloadOnlineSubtitle(item);
        await loadVttSubtitleFromProxy(
          `http://127.0.0.1:${proxyPort}/subtitle?path=${encodeURIComponent(filePath)}`,
          `${item.language} • ${item.source}`
        );
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Subtitle download failed', 'error');
      }
    },
    [proxyPort, loadVttSubtitleFromProxy, onNotify]
  );

  const commitNumZap = useCallback(
    (code: string) => {
      setNumZapBuffer('');
      if (!code || !target.channelList?.length || !target.onSelectChannel) return;
      const num = parseInt(code, 10);
      const found =
        target.channelList.find((c) => Number(c.num) === num) ||
        target.channelList[num - 1];
      if (found) {
        target.onSelectChannel(found);
      } else {
        onNotify(`Channel #${num} not found`, 'error');
      }
    },
    [target, onNotify]
  );

  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Mouse auto-hide controls
  const pokeUi = useCallback(() => {
    setUiVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (playing && !showQualityMenu && !showAudioMenu && !showSubMenu && !showSleepMenu && !showChannelHud) {
        setUiVisible(false);
      }
    }, 3000);
  }, [playing, showQualityMenu, showAudioMenu, showSubMenu, showSleepMenu, showChannelHud]);

  // Remote status telemetry & command listener from Phone Companion
  const displayDuration = Math.max(duration, knownDuration);
  useEffect(() => {
    window.iptvAPI.sendRemoteStatus({
      active: true,
      title: target.title,
      subtitle: target.subtitle || '',
      mediaType: target.mediaType,
      playing,
      currentTime,
      duration: displayDuration,
      volume,
      muted,
      quality
    });
  }, [target.title, target.subtitle, target.mediaType, playing, Math.floor(currentTime), displayDuration, volume, muted, quality]);

  useEffect(() => {
    return window.iptvAPI.onRemoteCommand((cmd) => {
      if (cmd.action === 'togglePlay') togglePlay();
      else if (cmd.action === 'seek' && !isLive) seekTo(currentTime + Number(cmd.value || 0));
      else if (cmd.action === 'volume') handleVolumeChange(Number(cmd.value ?? 1));
      else if (cmd.action === 'mute') {
        setMuted((prev) => {
          const next = !prev;
          if (videoRef.current) videoRef.current.muted = next;
          return next;
        });
      } else if (cmd.action === 'zap' && isLive && onZapChannel) {
        onZapChannel(Number(cmd.value) < 0 ? -1 : 1);
      } else if (cmd.action === 'fullscreen') toggleFullscreen();
      else if (cmd.action === 'nextEpisode' && target.onPlayNextEpisode) target.onPlayNextEpisode();
      else if (cmd.action === 'quality' && cmd.value) handleSelectQuality(cmd.value as VideoQuality);
      else if (cmd.action === 'close') handleClose();
      pokeUi();
    });
  }, [
    togglePlay,
    isLive,
    seekTo,
    currentTime,
    handleVolumeChange,
    onZapChannel,
    toggleFullscreen,
    target,
    handleSelectQuality,
    handleClose,
    pokeUi
  ]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (e.key === 'Escape') {
          setShowChannelHud(false);
          closeAllMenus();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (showChannelHud) {
          setShowChannelHud(false);
        } else if (showQualityMenu || showAudioMenu || showSubMenu || showSleepMenu) {
          closeAllMenus();
        } else if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          handleClose();
        }
      } else if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'l' && isLive && target.channelList?.length) {
        e.preventDefault();
        setShowChannelHud((prev) => !prev);
      } else if (e.key.toLowerCase() === 'm') {
        setMuted((prev) => {
          const next = !prev;
          applyAudioPipeline(volume, eqPreset, next);
          return next;
        });
      } else if (e.key.toLowerCase() === 'n' && target.onPlayNextEpisode) {
        target.onPlayNextEpisode();
      } else if (/^[0-9]$/.test(e.key) && isLive && target.channelList?.length && target.onSelectChannel) {
        e.preventDefault();
        setNumZapBuffer((prev) => {
          const next = (prev + e.key).slice(0, 4);
          if (numZapTimerRef.current) window.clearTimeout(numZapTimerRef.current);
          numZapTimerRef.current = window.setTimeout(() => commitNumZap(next), 1500);
          return next;
        });
      } else if (e.key === 'Enter' && numZapBuffer) {
        e.preventDefault();
        if (numZapTimerRef.current) window.clearTimeout(numZapTimerRef.current);
        commitNumZap(numZapBuffer);
      } else if (e.key === 'ArrowRight' && !isLive) {
        seekTo(currentTime + 10);
      } else if (e.key === 'ArrowLeft' && !isLive) {
        seekTo(currentTime - 10);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleVolumeChange(volume + 0.05);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleVolumeChange(volume - 0.05);
      } else if ((e.key === 'PageUp' || e.key === ']') && isLive && onZapChannel) {
        onZapChannel(1);
      } else if ((e.key === 'PageDown' || e.key === '[') && isLive && onZapChannel) {
        onZapChannel(-1);
      }
      pokeUi();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleClose,
    togglePlay,
    toggleFullscreen,
    isLive,
    seekTo,
    currentTime,
    pokeUi,
    showQualityMenu,
    showAudioMenu,
    showSubMenu,
    showSleepMenu,
    showChannelHud,
    closeAllMenus,
    target,
    handleVolumeChange,
    applyAudioPipeline,
    eqPreset,
    volume,
    muted,
    onZapChannel,
    numZapBuffer,
    commitNumZap
  ]);

  const handleSpeedCycle = () => {
    const rates = [1, 1.25, 1.5, 2, 0.75];
    const next = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
    setPlaybackRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  };

  const handlePip = async () => {
    const v = videoRef.current;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
      onNotify('Picture-in-Picture unavailable for this stream.', 'error');
    }
  };

  const handleLaunchExternal = async () => {
    try {
      const res = await window.iptvAPI.launchExternalPlayer({
        playerType: 'ffplay',
        streamUrl: target.streamUrl,
        title: target.title
      });
      onNotify(`Opened in external player (${res.launched})`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'External player not found.', 'error');
    }
  };

  const isRecording = activeRecordings.some((r) => r.url === target.streamUrl && r.status === 'downloading');
  const currentQualityLabel =
    quality === 'original' && hlsLevels.length > 1
      ? activeHlsLevel === -1
        ? 'Auto'
        : hlsLevels.find((l) => l.index === activeHlsLevel)?.label || 'Auto'
      : quality === 'original'
      ? 'Original'
      : quality;

  const activeSubtitleCueText = useMemo(() => {
    if (!subtitleCues.length) return '';
    const adjustedTime = currentTime - subtitleOffsetSec;
    const matches = subtitleCues.filter((c) => adjustedTime >= c.start && adjustedTime <= c.end);
    return matches.map((c) => c.text).join('\n');
  }, [subtitleCues, currentTime, subtitleOffsetSec]);

  const remainingToNextSec =
    !isLive && target.onPlayNextEpisode && !nextDismissed && displayDuration > 45 && currentTime > 10
      ? Math.ceil(displayDuration - currentTime)
      : null;
  const showNextEpCard = remainingToNextSec !== null && remainingToNextSec <= 20 && remainingToNextSec >= 0;

  const showSkipIntro =
    !isLive &&
    !introSkipped &&
    (target.mediaType === 'series' || (target.subtitle || '').toLowerCase().includes('season')) &&
    currentTime >= 3 &&
    currentTime <= 240;

  const hudFilteredChannels = useMemo(() => {
    const list = target.channelList || [];
    if (!list.length) return [];
    const q = hudSearch.trim().toLowerCase();
    const favSet = new Set(target.liveFavoriteIds || []);
    const nowSec = Date.now() / 1000;
    return list
      .filter((ch) => {
        if (hudFilter === 'fav' && !favSet.has(String(ch.stream_id))) return false;
        if (hudFilter !== 'all' && hudFilter !== 'fav' && String(ch.category_id || '') !== hudFilter) return false;
        if (q && !ch.name.toLowerCase().includes(q) && !String(ch.num || '').includes(q)) return false;
        return true;
      })
      .slice(0, 120)
      .map((ch) => {
        const listEpg = (ch.epg_channel_id && target.xmltvMap?.[ch.epg_channel_id]) || [];
        const nowProg = listEpg.find((p) => {
          const s = p.start_timestamp ? Number(p.start_timestamp) : Date.parse(p.start || '') / 1000;
          const e = p.stop_timestamp ? Number(p.stop_timestamp) : Date.parse(p.end || '') / 1000;
          return Number.isFinite(s) && Number.isFinite(e) && nowSec >= s && nowSec <= e;
        }) || listEpg[0];
        return { ch, nowTitle: nowProg?.title || '' };
      });
  }, [target.channelList, target.liveFavoriteIds, target.xmltvMap, hudSearch, hudFilter]);

  const anyMenuOpen = showQualityMenu || showAudioMenu || showSubMenu || showSleepMenu;

  return (
    <div
      ref={containerRef}
      className={`player-overlay ${!uiVisible && playing && !errorMsg && !anyMenuOpen && !showChannelHud ? 'player-hidden-ui' : ''}`}
      onMouseMove={pokeUi}
    >
      <div
        className="player-stage"
        onDoubleClick={toggleFullscreen}
        onClick={() => {
          if (anyMenuOpen) closeAllMenus();
          if (showChannelHud) setShowChannelHud(false);
        }}
      >
        <video
          ref={videoRef}
          crossOrigin="anonymous"
          className="player-video"
          style={{ objectFit }}
          onClick={togglePlay}
        />

        {numZapBuffer && <div className="num-zap-osd">CH {numZapBuffer}</div>}

        {showSkipIntro && (
          <button
            type="button"
            className="skip-intro-pill"
            onClick={(e) => {
              e.stopPropagation();
              setIntroSkipped(true);
              seekTo(currentTime + 85);
              onNotify('Skipped +85s intro', 'info');
            }}
          >
            <SkipForward size={15} />
            Skip Intro (+85s)
          </button>
        )}

        {showChannelHud && target.channelList && target.channelList.length > 0 && (
          <div className="channel-hud" onClick={(e) => e.stopPropagation()}>
            <div className="channel-hud-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: 13.5 }}>
                <Tv size={15} style={{ color: 'var(--accent)' }} />
                <span>Quick Channels ({target.channelList.length})</span>
              </div>
              <button type="button" className="icon-btn" onClick={() => setShowChannelHud(false)}>
                ✕
              </button>
            </div>
            <div style={{ padding: '8px 12px 0' }}>
              <input
                type="text"
                className="input"
                placeholder="Search channels or #number..."
                value={hudSearch}
                onChange={(e) => setHudSearch(e.target.value)}
                style={{ width: '100%', padding: '6px 10px', fontSize: 12.5 }}
              />
            </div>
            <div className="channel-hud-tabs">
              <button
                type="button"
                className={`btn btn-sm ${hudFilter === 'all' ? 'btn-primary' : ''}`}
                style={{ fontSize: 11 }}
                onClick={() => setHudFilter('all')}
              >
                All
              </button>
              <button
                type="button"
                className={`btn btn-sm ${hudFilter === 'fav' ? 'btn-primary' : ''}`}
                style={{ fontSize: 11 }}
                onClick={() => setHudFilter('fav')}
              >
                ★ Favorites
              </button>
              {target.channelCategories && target.channelCategories.length > 0 && (
                <select
                  className="input"
                  value={hudFilter === 'all' || hudFilter === 'fav' ? '' : hudFilter}
                  onChange={(e) => setHudFilter(e.target.value || 'all')}
                  style={{ flex: 1, fontSize: 11, padding: '2px 6px' }}
                >
                  <option value="">Category...</option>
                  {target.channelCategories.map((c) => (
                    <option key={c.category_id} value={c.category_id}>
                      {c.category_name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="channel-hud-list">
              {hudFilteredChannels.map(({ ch, nowTitle }) => {
                const isActive = `live_${ch.stream_id}` === target.key;
                return (
                  <button
                    key={ch.stream_id}
                    type="button"
                    className={`channel-hud-item ${isActive ? 'active' : ''}`}
                    onClick={() => target.onSelectChannel?.(ch)}
                  >
                    {ch.stream_icon ? (
                      <img
                        src={ch.stream_icon}
                        alt=""
                        style={{ width: 28, height: 28, objectFit: 'contain', borderRadius: 6, background: 'rgba(255,255,255,0.06)' }}
                        onError={(e) => (e.currentTarget.style.display = 'none')}
                      />
                    ) : (
                      <div style={{ width: 28, height: 28, borderRadius: 6, background: 'rgba(56,189,248,0.16)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700 }}>
                        {ch.num || '#'}
                      </div>
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {ch.num ? `${ch.num}. ` : ''}
                        {ch.name}
                      </div>
                      {nowTitle && (
                        <div style={{ fontSize: 11, color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {nowTitle}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {activeSubtitleCueText && (
          <div className="subtitle-overlay">
            <div className={`subtitle-text size-${subtitleSize}`}>{activeSubtitleCueText}</div>
          </div>
        )}

        {showNextEpCard && target.onPlayNextEpisode && (
          <div className="next-ep-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--accent)' }}>
              Up Next in {remainingToNextSec}s
            </div>
            <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {target.nextEpisodeTitle || 'Next Episode'}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-sm btn-primary" style={{ flex: 1 }} onClick={target.onPlayNextEpisode}>
                <SkipForward size={14} />
                Play Now
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setNextDismissed(true)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {(buffering || errorMsg || reconnectBanner) && (
          <div className="player-center-msg">
            {errorMsg ? (
              <>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#fda4af' }}>Playback Issue</div>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)', maxWidth: 460 }}>{errorMsg}</div>
                <div style={{ display: 'flex', gap: 10, marginTop: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button type="button" className="btn btn-primary" onClick={handleRetry}>
                    <RotateCw size={14} />
                    Retry Playback
                  </button>
                  <button type="button" className="btn" onClick={() => setEngine('h264')}>
                    Try FFmpeg H.264 Mode
                  </button>
                  <button type="button" className="btn" onClick={handleLaunchExternal}>
                    <ExternalLink size={15} />
                    Open in External Player
                  </button>
                </div>
              </>
            ) : (
              <>
                <div
                  style={{
                    width: 40,
                    height: 40,
                    border: '3px solid rgba(255,255,255,0.18)',
                    borderTopColor: 'var(--accent)',
                    borderRadius: '50%'
                  }}
                  className="spin"
                />
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  {reconnectBanner || `Buffering stream (${quality !== 'original' ? quality : engine.toUpperCase()})...`}
                </div>
              </>
            )}
          </div>
        )}

        <div className="player-topbar" onDoubleClick={handleToggleMaximize}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
            <button type="button" className="btn btn-sm" onClick={handleClose}>
              <ArrowLeft size={15} />
              Back
            </button>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 15, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {target.title}
              </div>
              {(target.subtitle || videoResolution) && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {[target.subtitle, videoResolution].filter(Boolean).join(' • ')}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {isLive && target.channelList && target.channelList.length > 0 && (
              <button
                type="button"
                className={`btn btn-sm ${showChannelHud ? 'btn-primary' : ''}`}
                onClick={() => setShowChannelHud((v) => !v)}
                title="Channel List & EPG Drawer (L)"
              >
                <List size={14} />
                Channels
              </button>
            )}

            <button
              type="button"
              className="btn btn-sm"
              onClick={handleScreenshot}
              title="Save Video Screenshot to Downloads/Screenshots"
            >
              <Camera size={14} />
              Snap
            </button>

            <div className="quality-menu-wrap">
              <button
                type="button"
                className={`btn btn-sm ${sleepMode !== 'off' ? 'btn-primary' : ''}`}
                onClick={() => {
                  const next = !showSleepMenu;
                  closeAllMenus();
                  setShowSleepMenu(next);
                }}
                title="Sleep Timer"
              >
                <Moon size={14} />
                {sleepRemainingSec !== null
                  ? formatDuration(sleepRemainingSec)
                  : sleepMode === 'end'
                  ? 'End of Ep'
                  : 'Sleep'}
              </button>
              {showSleepMenu && (
                <div className="quality-menu" style={{ minWidth: 165, top: '100%', bottom: 'auto', marginTop: 6 }}>
                  {([
                    { value: 'off', label: 'Off' },
                    { value: '15', label: '15 minutes' },
                    { value: '30', label: '30 minutes' },
                    { value: '60', label: '60 minutes' },
                    { value: 'end', label: 'End of Video / Ep' }
                  ] as const).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`quality-option ${sleepMode === opt.value ? 'active' : ''}`}
                      onClick={() => handleSelectSleepTimer(opt.value)}
                    >
                      <span>{opt.label}</span>
                      {sleepMode === opt.value && <Check size={14} />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {target.onPlayNextEpisode && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={target.onPlayNextEpisode}
                title={`Next Episode (N): ${target.nextEpisodeTitle || ''}`}
              >
                <SkipForward size={14} />
                Next Ep
              </button>
            )}

            <div className="engine-group" title="Decoder engine">
              {(['auto', 'remux', 'h264'] as EngineMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`engine-btn ${engine === mode ? 'active' : ''}`}
                  onClick={() => {
                    autoFallbackTriedRef.current = true;
                    if (!isLive && currentTime > 1) {
                      setSeekOffset(Math.floor(currentTime));
                    }
                    setEngine(mode);
                  }}
                >
                  {mode === 'auto' ? 'Auto' : mode === 'remux' ? 'FFmpeg Remux' : 'H.264'}
                </button>
              ))}
            </div>

            {isLive && onToggleRecord && (
              <button
                type="button"
                className={`btn btn-sm ${isRecording ? 'btn-danger' : ''}`}
                onClick={() => onToggleRecord(target.title, target.streamUrl, target.poster)}
              >
                <Radio size={14} />
                {isRecording ? 'Stop Rec' : 'Record'}
              </button>
            )}

            {!isLive && !target.isLocalFile && onDownloadCurrent && (
              <button
                type="button"
                className="btn btn-sm btn-indigo"
                onClick={() => onDownloadCurrent(target)}
              >
                <Download size={14} />
                Download
              </button>
            )}

            <button
              type="button"
              className="btn btn-sm"
              onClick={handleLaunchExternal}
              title="Launch in FFplay / VLC external window"
            >
              <ExternalLink size={14} />
              External
            </button>

            <div className="player-win-controls">
              <button
                type="button"
                className="win-btn"
                aria-label="Minimize"
                onClick={() => window.iptvAPI.windowMinimize()}
                title="Minimize Window"
              >
                <Minus size={14} />
              </button>
              <button
                type="button"
                className="win-btn"
                aria-label={isMaximized ? 'Restore' : 'Maximize'}
                onClick={handleToggleMaximize}
                title={isMaximized ? 'Restore Window' : 'Maximize Window'}
              >
                {isMaximized ? <Copy size={13} /> : <Square size={12} />}
              </button>
              <button
                type="button"
                className="win-btn close"
                aria-label="Close"
                onClick={handleClose}
                title="Close Player (Esc)"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        </div>

        <div className="player-controls" onClick={(e) => e.stopPropagation()}>
          {!isLive && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 12, minWidth: 52, textAlign: 'right' }}>
                {formatDuration(currentTime)}
              </span>
              <div className="seek-wrap">
                {hoverSeek && (
                  <div className="seek-tooltip" style={{ left: `${hoverSeek.pct * 100}%` }}>
                    {!isLive && proxyPort > 0 && thumbTime !== null && (
                      <div className="thumb-preview-box">
                        <img
                          src={`http://127.0.0.1:${proxyPort}/thumbnail?url=${encodeURIComponent(target.streamUrl)}&t=${thumbTime}`}
                          alt=""
                          onError={(e) => {
                            if (e.currentTarget.parentElement) {
                              e.currentTarget.parentElement.style.display = 'none';
                            }
                          }}
                        />
                      </div>
                    )}
                    <div>{formatDuration(hoverSeek.time)}</div>
                  </div>
                )}
                <input
                  type="range"
                  className="seek-slider"
                  min={0}
                  max={displayDuration > 0 ? displayDuration : Math.max(currentTime + 10, 100)}
                  step={1}
                  value={displayDuration > 0 ? Math.min(currentTime, displayDuration) : currentTime}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                    const maxVal = displayDuration > 0 ? displayDuration : Math.max(currentTime + 10, 100);
                    setHoverSeek({ pct, time: pct * maxVal });
                  }}
                  onMouseLeave={() => setHoverSeek(null)}
                />
              </div>
              <span style={{ fontSize: 12, minWidth: 52, color: 'var(--text-secondary)' }}>
                {displayDuration > 0 ? formatDuration(displayDuration) : '--:--'}
              </span>
            </div>
          )}

          <div className="controls-row">
            <div className="controls-left">
              {isLive && onZapChannel && (
                <button type="button" className="icon-btn" onClick={() => onZapChannel(-1)} title="Previous channel">
                  <ChevronLeft size={18} />
                </button>
              )}

              <button type="button" className="btn btn-sm btn-primary" onClick={togglePlay}>
                {playing ? <Pause size={16} /> : <Play size={16} />}
              </button>

              {isLive && onZapChannel && (
                <button type="button" className="icon-btn" onClick={() => onZapChannel(1)} title="Next channel">
                  <ChevronRight size={18} />
                </button>
              )}

              {!isLive && (
                <>
                  <button type="button" className="icon-btn" onClick={() => seekTo(currentTime - 10)} title="-10s">
                    <RotateCcw size={15} />
                  </button>
                  <button type="button" className="icon-btn" onClick={() => seekTo(currentTime + 10)} title="+10s">
                    <RotateCw size={15} />
                  </button>
                </>
              )}

              <button
                type="button"
                className="icon-btn"
                onClick={() => handleVolumeChange(muted || volume === 0 ? 1 : 0)}
                title={muted ? 'Unmute (M)' : 'Mute (M)'}
              >
                {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                style={{ width: 92, accentColor: volume > 1 ? '#f59e0b' : 'var(--accent)' }}
                title={`Volume: ${muted ? 0 : Math.round(volume * 100)}% (200% Booster)`}
              />
              {!muted && volume > 1 && (
                <span style={{ fontSize: 11, fontWeight: 700, color: '#fbbf24' }}>
                  {Math.round(volume * 100)}%
                </span>
              )}

              {isLive && (
                <span
                  style={{
                    marginLeft: 6,
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '3px 8px',
                    borderRadius: 99,
                    background: 'rgba(244, 63, 94, 0.2)',
                    color: '#fb7185'
                  }}
                >
                  ● LIVE
                </span>
              )}
            </div>

            <div className="controls-right">
              {/* Audio Boost, EQ & Track Menu */}
              <div className="quality-menu-wrap">
                <button
                  type="button"
                  className={`btn btn-sm ${eqPreset !== 'flat' || volume > 1 ? 'btn-primary' : ''}`}
                  onClick={() => {
                    const next = !showAudioMenu;
                    closeAllMenus();
                    setShowAudioMenu(next);
                  }}
                  title="Audio Equalizer, 200% Booster & Audio Tracks"
                >
                  <AudioLines size={14} />
                  <span>{eqPreset !== 'flat' ? EQ_PRESETS[eqPreset].label : 'Audio / EQ'}</span>
                </button>
                {showAudioMenu && (
                  <div className="quality-menu" style={{ minWidth: 250 }}>
                    <div style={{ padding: '6px 8px 8px', borderBottom: '1px solid var(--border-subtle)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-secondary)', marginBottom: 4 }}>
                        <span>Equalizer Preset</span>
                        <span style={{ color: volume > 1 ? '#fbbf24' : 'var(--text-primary)', fontWeight: 700 }}>
                          Vol {muted ? 0 : Math.round(volume * 100)}%
                        </span>
                      </div>
                      <div className="eq-preset-row">
                        {(Object.keys(EQ_PRESETS) as EqPresetKey[]).map((key) => (
                          <button
                            key={key}
                            type="button"
                            className={`eq-preset-btn ${eqPreset === key ? 'active' : ''}`}
                            onClick={() => handleSelectEqPreset(key)}
                          >
                            {EQ_PRESETS[key].label}
                          </button>
                        ))}
                      </div>
                    </div>
                    {hlsAudioTracks.length > 1
                      ? hlsAudioTracks.map((tr) => (
                          <button
                            key={tr.index}
                            type="button"
                            className={`quality-option ${activeHlsAudio === tr.index ? 'active' : ''}`}
                            onClick={() => handleSelectHlsAudio(tr.index, tr.label)}
                          >
                            <span>{tr.label}</span>
                            {activeHlsAudio === tr.index && <Check size={14} />}
                          </button>
                        ))
                      : probedAudioTracks.map((tr) => {
                          const label = [tr.title || tr.language?.toUpperCase() || `Track ${tr.audioIndex + 1}`, tr.codec]
                            .filter(Boolean)
                            .join(' • ');
                          const isActive = (selectedAudioIndex ?? 0) === tr.audioIndex;
                          return (
                            <button
                              key={tr.audioIndex}
                              type="button"
                              className={`quality-option ${isActive ? 'active' : ''}`}
                              onClick={() => handleSelectProbedAudio(tr.audioIndex, label)}
                            >
                              <span>{label}</span>
                              {isActive && <Check size={14} />}
                            </button>
                          );
                        })}
                  </div>
                )}
              </div>

              {/* Subtitles Menu */}
              {!isLive && (
                <div className="quality-menu-wrap">
                  <button
                    type="button"
                    className={`btn btn-sm ${activeSubtitleLabel !== 'Off' ? 'btn-primary' : ''}`}
                    onClick={() => {
                      const next = !showSubMenu;
                      closeAllMenus();
                      setShowSubMenu(next);
                    }}
                    title="Subtitles (.srt / .vtt / embedded)"
                  >
                    <Captions size={14} />
                    <span>{activeSubtitleLabel === 'Off' ? 'Subtitles' : 'CC On'}</span>
                  </button>
                  {showSubMenu && (
                    <div className="quality-menu" style={{ minWidth: 245 }}>
                      <button
                        type="button"
                        className={`quality-option ${activeSubtitleLabel === 'Off' ? 'active' : ''}`}
                        onClick={handleClearSubtitles}
                      >
                        <span>Off</span>
                        {activeSubtitleLabel === 'Off' && <Check size={14} />}
                      </button>

                      {hlsSubtitleTracks.map((tr) => (
                        <button
                          key={`hls-sub-${tr.index}`}
                          type="button"
                          className={`quality-option ${activeHlsSub === tr.index ? 'active' : ''}`}
                          onClick={() => handleSelectHlsSubtitle(tr.index, tr.label)}
                        >
                          <span>{tr.label} (HLS)</span>
                          {activeHlsSub === tr.index && <Check size={14} />}
                        </button>
                      ))}

                      {probedSubtitleTracks
                        .filter((st) => !st.isImageBased)
                        .map((st) => {
                          const label = [st.title || st.language?.toUpperCase() || `Subtitle ${st.subtitleIndex + 1}`, st.codec]
                            .filter(Boolean)
                            .join(' • ');
                          const endpoint = target.isLocalFile
                            ? `http://127.0.0.1:${proxyPort}/subtitle?url=${encodeURIComponent(target.streamUrl)}&track=${st.subtitleIndex}`
                            : `http://127.0.0.1:${proxyPort}/subtitle?url=${encodeURIComponent(target.streamUrl)}&track=${st.subtitleIndex}`;
                          return (
                            <button
                              key={`sub-${st.subtitleIndex}`}
                              type="button"
                              className={`quality-option ${activeSubtitleLabel === label ? 'active' : ''}`}
                              onClick={() => loadVttSubtitleFromProxy(endpoint, label)}
                            >
                              <span>{label}</span>
                              {activeSubtitleLabel === label && <Check size={14} />}
                            </button>
                          );
                        })}

                      <button type="button" className="quality-option" onClick={handlePickExternalSubtitle}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--accent)' }}>
                          <Upload size={13} />
                          Load .SRT / .VTT File...
                        </span>
                      </button>

                      <div style={{ borderTop: '1px solid var(--border-subtle)', padding: '8px', marginTop: 4 }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 5 }}>
                          Search Online Subtitles
                        </div>
                        <div style={{ display: 'flex', gap: 4, marginBottom: 5 }}>
                          <input
                            type="text"
                            className="input"
                            value={onlineSubQuery}
                            onChange={(e) => setOnlineSubQuery(e.target.value)}
                            placeholder="Title..."
                            style={{ flex: 1, fontSize: 11, padding: '4px 7px' }}
                          />
                          <select
                            className="input"
                            value={onlineSubLang}
                            onChange={(e) => setOnlineSubLang(e.target.value as 'all' | 'en' | 'ar')}
                            style={{ fontSize: 11, padding: '4px 5px', width: 58 }}
                          >
                            <option value="all">All</option>
                            <option value="en">EN</option>
                            <option value="ar">AR</option>
                          </select>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={searchingOnlineSub}
                            onClick={handleSearchOnlineSubs}
                            style={{ padding: '4px 8px' }}
                            title="Search Subtitles Online"
                          >
                            <Search size={12} />
                          </button>
                        </div>
                        {onlineSubResults.length > 0 && (
                          <div style={{ maxHeight: 150, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3 }}>
                            {onlineSubResults.slice(0, 10).map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                className="quality-option"
                                style={{ padding: '5px 7px', fontSize: 11 }}
                                onClick={() => handleDownloadOnlineSub(item)}
                              >
                                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1, textAlign: 'left' }}>
                                  [{item.language}] {item.title}
                                </span>
                                <Download size={11} style={{ flexShrink: 0, color: 'var(--accent)' }} />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {subtitleCues.length > 0 && (
                        <div style={{ borderTop: '1px solid var(--border-subtle)', padding: '6px 8px 2px', marginTop: 4 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-secondary)', marginBottom: 6 }}>
                            <span>Size:</span>
                            <div style={{ display: 'flex', gap: 4 }}>
                              {(['small', 'normal', 'large'] as const).map((sz) => (
                                <button
                                  key={sz}
                                  type="button"
                                  className={`btn btn-sm ${subtitleSize === sz ? 'btn-primary' : ''}`}
                                  style={{ padding: '2px 7px', fontSize: 10.5 }}
                                  onClick={() => setSubtitleSize(sz)}
                                >
                                  {sz[0].toUpperCase()}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-secondary)' }}>
                            <span>Sync ({subtitleOffsetSec > 0 ? `+${subtitleOffsetSec}` : subtitleOffsetSec}s):</span>
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ padding: '2px 7px', fontSize: 10.5 }}
                                onClick={() => setSubtitleOffsetSec((v) => Number((v - 0.5).toFixed(1)))}
                              >
                                -0.5s
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ padding: '2px 7px', fontSize: 10.5 }}
                                onClick={() => setSubtitleOffsetSec((v) => Number((v + 0.5).toFixed(1)))}
                              >
                                +0.5s
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Quality Menu */}
              <div className="quality-menu-wrap">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const next = !showQualityMenu;
                    closeAllMenus();
                    setShowQualityMenu(next);
                  }}
                  title="Change stream quality"
                >
                  <SlidersHorizontal size={14} />
                  <span>{currentQualityLabel}</span>
                </button>

                {showQualityMenu && (
                  <div className="quality-menu">
                    {quality === 'original' && hlsLevels.length > 1 && (
                      <>
                        <button
                          type="button"
                          className={`quality-option ${activeHlsLevel === -1 ? 'active' : ''}`}
                          onClick={() => handleSelectHlsLevel(-1, 'Auto')}
                        >
                          <span>Auto (HLS)</span>
                          {activeHlsLevel === -1 && <Check size={14} />}
                        </button>
                        {hlsLevels.map((lvl) => (
                          <button
                            key={lvl.index}
                            type="button"
                            className={`quality-option ${activeHlsLevel === lvl.index ? 'active' : ''}`}
                            onClick={() => handleSelectHlsLevel(lvl.index, lvl.label)}
                          >
                            <span>{lvl.label}</span>
                            {activeHlsLevel === lvl.index && <Check size={14} />}
                          </button>
                        ))}
                      </>
                    )}
                    {QUALITY_OPTIONS.filter((opt) => opt.value !== 'original' || quality !== 'original' || hlsLevels.length <= 1).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={`quality-option ${quality === opt.value ? 'active' : ''}`}
                          onClick={() => handleSelectQuality(opt.value)}
                        >
                          <span>{opt.label}</span>
                          <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 'auto' }}>
                            {opt.hint}
                          </span>
                          {quality === opt.value && <Check size={14} />}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              {!isLive && (
                <button type="button" className="btn btn-sm" onClick={handleSpeedCycle} title="Playback speed">
                  {playbackRate}x
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  setObjectFit((prev) => (prev === 'contain' ? 'cover' : prev === 'cover' ? 'fill' : 'contain'))
                }
                title="Aspect ratio mode"
              >
                {objectFit === 'contain' ? 'Fit' : objectFit === 'cover' ? 'Zoom' : 'Stretch'}
              </button>
              <button type="button" className="icon-btn" onClick={handlePip} title="Picture-in-Picture">
                <PictureInPicture2 size={15} />
              </button>
              <button type="button" className="icon-btn" onClick={toggleFullscreen} title="Fullscreen (F)">
                {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
