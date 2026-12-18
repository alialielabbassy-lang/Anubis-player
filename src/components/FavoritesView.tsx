import React, { useState } from 'react';
import { Clapperboard, Download, Film, Heart, Play, Smartphone, Tv } from 'lucide-react';
import { FavoritesMap, LiveStream, SeriesItem, VodItem } from '../types/iptv';

interface FavoritesViewProps {
  favorites: FavoritesMap;
  onPlayChannel: (ch: LiveStream) => void;
  onPlayMovie: (movie: VodItem) => void;
  onDownloadMovie: (movie: VodItem) => void;
  onOpenSeries: (series: SeriesItem) => void;
  onOpenSyncModal: () => void;
  onRemoveFavorite: (mediaType: 'live' | 'vod' | 'series', item: unknown) => void;
  onReorderFavorites?: (mediaType: 'live' | 'vod' | 'series', orderedList: unknown[]) => void;
}

export const FavoritesView: React.FC<FavoritesViewProps> = ({
  favorites,
  onPlayChannel,
  onPlayMovie,
  onDownloadMovie,
  onOpenSeries,
  onOpenSyncModal,
  onRemoveFavorite,
  onReorderFavorites
}) => {
  const [subTab, setSubTab] = useState<'live' | 'vod' | 'series'>('live');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  const handleDropItem = (mediaType: 'live' | 'vod' | 'series', list: unknown[], targetIdx: number) => {
    if (dragIdx === null || dragIdx === targetIdx || !onReorderFavorites) return;
    const next = [...list];
    const [moved] = next.splice(dragIdx, 1);
    next.splice(targetIdx, 0, moved);
    setDragIdx(null);
    setOverIdx(null);
    onReorderFavorites(mediaType, next);
  };

  return (
    <div className="catalog-main">
      <div className="view-header">
        <div>
          <div className="view-title">
            <Heart size={20} color="var(--danger)" />
            <span>Favorites</span>
          </div>
          <div className="view-subtitle">
            {favorites.live.length} channels • {favorites.vod.length} movies • {favorites.series.length} series
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button type="button" className="btn btn-sm btn-indigo" onClick={onOpenSyncModal}>
            <Smartphone size={14} />
            Phone &amp; TV Sync
          </button>

          <div className="tab-strip" style={{ marginBottom: 0, width: 320 }}>
          <button type="button" className={`tab-pill ${subTab === 'live' ? 'active' : ''}`} onClick={() => setSubTab('live')}>
            Live ({favorites.live.length})
          </button>
          <button type="button" className={`tab-pill ${subTab === 'vod' ? 'active' : ''}`} onClick={() => setSubTab('vod')}>
            Movies ({favorites.vod.length})
          </button>
          <button type="button" className={`tab-pill ${subTab === 'series' ? 'active' : ''}`} onClick={() => setSubTab('series')}>
            Series ({favorites.series.length})
          </button>
          </div>
        </div>
      </div>

      <div className="scroll-area">
        {subTab === 'live' && (
          favorites.live.length === 0 ? (
            <div className="empty-state">
              <Tv size={36} />
              <div>No favorite channels yet</div>
            </div>
          ) : (
            <div className="channel-grid">
              {favorites.live.map((ch, idx) => (
                <div
                  key={String(ch.stream_id)}
                  draggable={Boolean(onReorderFavorites)}
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOverIdx(idx);
                  }}
                  onDrop={() => handleDropItem('live', favorites.live, idx)}
                  onDragEnd={() => {
                    setDragIdx(null);
                    setOverIdx(null);
                  }}
                  className={`channel-card ${dragIdx === idx ? 'dnd-dragging' : ''} ${overIdx === idx && dragIdx !== idx ? 'dnd-over' : ''}`}
                  onClick={() => onPlayChannel(ch)}
                  title={onReorderFavorites ? 'Drag to reorder favorites' : undefined}
                >
                  <div className="channel-logo">
                    {ch.stream_icon ? <img src={ch.stream_icon} alt="" /> : <Tv size={22} />}
                  </div>
                  <div className="channel-meta">
                    <div className="channel-name">{ch.name}</div>
                    <div className="channel-sub">Live Channel</div>
                  </div>
                  <button
                    type="button"
                    className="icon-btn fav-active"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveFavorite('live', ch);
                    }}
                  >
                    <Heart size={14} fill="currentColor" />
                  </button>
                </div>
              ))}
            </div>
          )
        )}

        {subTab === 'vod' && (
          favorites.vod.length === 0 ? (
            <div className="empty-state">
              <Film size={36} />
              <div>No favorite movies yet</div>
            </div>
          ) : (
            <div className="poster-grid">
              {favorites.vod.map((movie, idx) => (
                <div
                  key={String(movie.stream_id)}
                  draggable={Boolean(onReorderFavorites)}
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOverIdx(idx);
                  }}
                  onDrop={() => handleDropItem('vod', favorites.vod, idx)}
                  onDragEnd={() => {
                    setDragIdx(null);
                    setOverIdx(null);
                  }}
                  className={`poster-card ${dragIdx === idx ? 'dnd-dragging' : ''} ${overIdx === idx && dragIdx !== idx ? 'dnd-over' : ''}`}
                  onClick={() => onPlayMovie(movie)}
                >
                  <div className="poster-thumb">
                    {movie.stream_icon ? <img src={movie.stream_icon} alt={movie.name} /> : <Film size={36} />}
                    <button
                      type="button"
                      className="fav-float-btn active"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveFavorite('vod', movie);
                      }}
                    >
                      <Heart size={14} fill="currentColor" />
                    </button>
                    <div className="poster-overlay" onClick={(e) => e.stopPropagation()}>
                      <button type="button" className="btn btn-sm btn-primary" style={{ flex: 1 }} onClick={() => onPlayMovie(movie)}>
                        <Play size={13} />
                        Play
                      </button>
                      <button type="button" className="icon-btn" onClick={() => onDownloadMovie(movie)}>
                        <Download size={14} />
                      </button>
                    </div>
                  </div>
                  <div className="poster-body">
                    <div className="poster-title">{movie.name}</div>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {subTab === 'series' && (
          favorites.series.length === 0 ? (
            <div className="empty-state">
              <Clapperboard size={36} />
              <div>No favorite series yet</div>
            </div>
          ) : (
            <div className="poster-grid">
              {favorites.series.map((s: SeriesItem, idx) => (
                <div
                  key={String(s.series_id)}
                  draggable={Boolean(onReorderFavorites)}
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOverIdx(idx);
                  }}
                  onDrop={() => handleDropItem('series', favorites.series, idx)}
                  onDragEnd={() => {
                    setDragIdx(null);
                    setOverIdx(null);
                  }}
                  className={`poster-card ${dragIdx === idx ? 'dnd-dragging' : ''} ${overIdx === idx && dragIdx !== idx ? 'dnd-over' : ''}`}
                  onClick={() => onOpenSeries(s)}
                >
                  <div className="poster-thumb">
                    {s.cover ? <img src={s.cover} alt={s.name} /> : <Clapperboard size={36} />}
                    <button
                      type="button"
                      className="fav-float-btn active"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveFavorite('series', s);
                      }}
                    >
                      <Heart size={14} fill="currentColor" />
                    </button>
                  </div>
                  <div className="poster-body">
                    <div className="poster-title">{s.name}</div>
                  </div>
                </div>
              ))}
            </div>
          )
        )}
      </div>
    </div>
  );
};
