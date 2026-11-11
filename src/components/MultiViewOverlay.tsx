import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import { ArrowLeft, Columns2, LayoutGrid, Maximize, Volume2, VolumeX } from 'lucide-react';
import {
  EngineMode,
  LiveStream,
  Playlist,
  buildClientStreamUrl
} from '../types/iptv';

interface MultiViewTileProps {
  index: number;
  playlist: Playlist;
  channels: LiveStream[];
  selectedChannel: LiveStream | null;
  proxyPort: number;
  liveFormat: 'ts' | 'm3u8';
  defaultEngine: EngineMode;
  isAudioActive: boolean;
  allMuted: boolean;
  onFocusAudio: () => void;
  onChangeChannel: (streamId: string) => void;
}

const MultiViewTile: React.FC<MultiViewTileProps> = ({
  index,
  playlist,
  channels,
  selectedChannel,
  proxyPort,
  liveFormat,
  defaultEngine,
  isAudioActive,
  allMuted,
  onFocusAudio,
  onChangeChannel
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const tsRef = useRef<mpegts.Player | null>(null);
  const [useRemux, setUseRemux] = useState(defaultEngine === 'remux' || defaultEngine === 'h264');
  const [statusMsg, setStatusMsg] = useState<string>('');

  const streamUrl = useMemo(() => {
    if (!selectedChannel) return '';
    return buildClientStreamUrl(playlist, 'live', selectedChannel, liveFormat);
  }, [playlist, selectedChannel, liveFormat]);

  useEffect(() => {
    setUseRemux(defaultEngine === 'remux' || defaultEngine === 'h264');
  }, [selectedChannel?.stream_id, defaultEngine]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = allMuted || !isAudioActive;
    }
  }, [isAudioActive, allMuted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !streamUrl || !proxyPort) return;

    const cleanup = () => {
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {
          // ignore
        }
        hlsRef.current = null;
      }
      if (tsRef.current) {
        try {
          tsRef.current.pause();
          tsRef.current.unload();
          tsRef.current.detachMediaElement();
          tsRef.current.destroy();
        } catch {
          // ignore
        }
        tsRef.current = null;
      }
      video.removeAttribute('src');
      video.load();
    };

    cleanup();
    setStatusMsg('Connecting...');
    const proxyBase = `http://127.0.0.1:${proxyPort}`;
    const lowerUrl = streamUrl.toLowerCase();

    if (useRemux) {
      video.src = `${proxyBase}/transcode?url=${encodeURIComponent(
        streamUrl
      )}&mode=remux&quality=original&live=1&start=0`;
      video.muted = allMuted || !isAudioActive;
      video.play().catch(() => {});
      return cleanup;
    }

    const proxied = `${proxyBase}/stream?url=${encodeURIComponent(streamUrl)}`;
    const isHls = lowerUrl.includes('.m3u8');
    const isTs = !isHls && (lowerUrl.endsWith('.ts') || !lowerUrl.includes('.mp4'));

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, lowLatencyMode: true });
      hlsRef.current = hls;
      hls.loadSource(proxied);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setStatusMsg('');
        video.muted = allMuted || !isAudioActive;
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) setUseRemux(true);
      });
      return cleanup;
    }

    if (isTs && mpegts.getFeatureList().mseLivePlayback) {
      const player = mpegts.createPlayer(
        { type: 'mpegts', isLive: true, url: proxied },
        { enableStashBuffer: true, stashInitialSize: 256 }
      );
      tsRef.current = player;
      player.attachMediaElement(video);
      player.load();
      video.muted = allMuted || !isAudioActive;
      player.play()?.catch(() => {});
      player.on(mpegts.Events.ERROR, () => setUseRemux(true));
      return cleanup;
    }

    video.src = proxied;
    video.muted = allMuted || !isAudioActive;
    video.play().catch(() => {});
    return cleanup;
  }, [streamUrl, proxyPort, useRemux]);

  const optionChannels = useMemo(() => channels.slice(0, 400), [channels]);

  return (
    <div
      className={`multiview-tile ${isAudioActive && !allMuted ? 'active-audio' : ''}`}
      onClick={onFocusAudio}
    >
      {selectedChannel ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          onPlaying={() => setStatusMsg('')}
          onWaiting={() => setStatusMsg('Buffering...')}
          onError={() => {
            if (!useRemux) setUseRemux(true);
            else setStatusMsg('Stream offline or unsupported');
          }}
        />
      ) : (
        <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Select a channel above</div>
      )}

      {statusMsg && selectedChannel && (
        <div
          style={{
            position: 'absolute',
            bottom: 12,
            left: 12,
            padding: '4px 9px',
            borderRadius: 6,
            background: 'rgba(0,0,0,0.72)',
            color: 'var(--text-secondary)',
            fontSize: 11.5
          }}
        >
          {statusMsg}
        </div>
      )}

      <div className="multiview-tile-hud" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
          <button
            type="button"
            className="btn btn-sm"
            style={{
              background: isAudioActive && !allMuted ? 'var(--accent)' : 'rgba(10,14,24,0.82)',
              color: isAudioActive && !allMuted ? '#04131a' : '#fff',
              padding: '4px 8px'
            }}
            onClick={onFocusAudio}
            title="Focus audio on this screen"
          >
            {isAudioActive && !allMuted ? <Volume2 size={13} /> : <VolumeX size={13} />}
            <span>#{index + 1}</span>
          </button>

          <select
            className="select-input"
            style={{
              maxWidth: 260,
              padding: '4px 8px',
              fontSize: 12,
              background: 'rgba(10,14,24,0.86)'
            }}
            value={selectedChannel ? String(selectedChannel.stream_id) : ''}
            onChange={(e) => onChangeChannel(e.target.value)}
          >
            <option value="">-- Choose Channel --</option>
            {selectedChannel &&
              !optionChannels.some((c) => String(c.stream_id) === String(selectedChannel.stream_id)) && (
                <option value={String(selectedChannel.stream_id)}>{selectedChannel.name}</option>
              )}
            {optionChannels.map((c) => (
              <option key={String(c.stream_id)} value={String(c.stream_id)}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          className="btn btn-sm"
          style={{
            background: useRemux ? 'rgba(34,211,238,0.2)' : 'rgba(10,14,24,0.82)',
            padding: '4px 8px',
            fontSize: 11
          }}
          onClick={() => setUseRemux((v) => !v)}
          title="Toggle FFmpeg Remux compatibility mode"
        >
          {useRemux ? 'Remux ON' : 'Direct'}
        </button>
      </div>
    </div>
  );
};

interface MultiViewOverlayProps {
  playlist: Playlist;
  channels: LiveStream[];
  initialChannels?: LiveStream[];
  proxyPort: number;
  liveFormat: 'ts' | 'm3u8';
  defaultEngine: EngineMode;
  onClose: () => void;
}

export const MultiViewOverlay: React.FC<MultiViewOverlayProps> = ({
  playlist,
  channels,
  initialChannels,
  proxyPort,
  liveFormat,
  defaultEngine,
  onClose
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState<'split-2' | 'split-4'>('split-2');
  const [activeAudioIdx, setActiveAudioIdx] = useState(0);
  const [allMuted, setAllMuted] = useState(false);

  const [slots, setSlots] = useState<string[]>(() => {
    const seed = initialChannels && initialChannels.length > 0 ? initialChannels : channels;
    return [0, 1, 2, 3].map((i) => (seed[i] ? String(seed[i].stream_id) : ''));
  });

  const channelMap = useMemo(() => {
    const map = new Map<string, LiveStream>();
    for (const c of channels) map.set(String(c.stream_id), c);
    return map;
  }, [channels]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const tileCount = layout === 'split-2' ? 2 : 4;

  const handleToggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  return (
    <div ref={containerRef} className="multiview-overlay">
      <div className="multiview-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <ArrowLeft size={14} />
            Back
          </button>
          <div style={{ fontWeight: 700, fontSize: 14 }}>
            Multi-Screen Live TV
            <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--text-secondary)', marginLeft: 10 }}>
              Click any screen to focus its audio
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className={`btn btn-sm ${layout === 'split-2' ? 'btn-primary' : ''}`}
            onClick={() => setLayout('split-2')}
          >
            <Columns2 size={14} />
            2 Screens
          </button>
          <button
            type="button"
            className={`btn btn-sm ${layout === 'split-4' ? 'btn-primary' : ''}`}
            onClick={() => setLayout('split-4')}
          >
            <LayoutGrid size={14} />
            4 Screens
          </button>
          <button
            type="button"
            className={`btn btn-sm ${allMuted ? 'btn-danger' : ''}`}
            onClick={() => setAllMuted((v) => !v)}
          >
            {allMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
            {allMuted ? 'Unmute' : 'Mute All'}
          </button>
          <button type="button" className="btn btn-sm" onClick={handleToggleFullscreen}>
            <Maximize size={14} />
          </button>
        </div>
      </div>

      <div className={`multiview-grid ${layout}`}>
        {Array.from({ length: tileCount }).map((_, idx) => (
          <MultiViewTile
            key={idx}
            index={idx}
            playlist={playlist}
            channels={channels}
            selectedChannel={slots[idx] ? channelMap.get(slots[idx]) || null : null}
            proxyPort={proxyPort}
            liveFormat={liveFormat}
            defaultEngine={defaultEngine}
            isAudioActive={activeAudioIdx === idx}
            allMuted={allMuted}
            onFocusAudio={() => {
              setAllMuted(false);
              setActiveAudioIdx(idx);
            }}
            onChangeChannel={(streamId) =>
              setSlots((prev) => prev.map((val, i) => (i === idx ? streamId : val)))
            }
          />
        ))}
      </div>
    </div>
  );
};
