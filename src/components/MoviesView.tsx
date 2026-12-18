import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Eye, EyeOff, Film, HardDrive, Heart, Play, Sparkles, Star, Video, X } from 'lucide-react';
import {
  Category,
  DownloadTask,
  HistoryEntry,
  Playlist,
  TmdbDetails,
  VodDetailResponse,
  VodItem,
  buildClientStreamUrl,
  extractYearFromTitle,
  isAdultCategoryName,
  normalizeSearchText
} from '../types/iptv';

function extractYoutubeId(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const m = /(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/.exec(trimmed);
  return m ? m[1] : '';
}

interface MoviesViewProps {
  playlist: Playlist;
  categories: Category[];
  movies: VodItem[];
  favoriteIds: Set<string>;
  searchQuery: string;
  historyByKey: Map<string, HistoryEntry>;
  findOfflineFile: (title: string, streamUrl?: string) => DownloadTask | undefined;
  hiddenCategoryIds: Set<string>;
  parentalUnlocked: boolean;
  autoHideAdultCategories: boolean;
  hasTmdbKey?: boolean;
  initialMovie?: VodItem | null;
  onConsumeInitialMovie?: () => void;
  onToggleHideCategory: (categoryId: string, categoryName: string) => void;
  onPlayMovie: (movie: VodItem, detail?: VodDetailResponse | null) => void;
  onDownloadMovie: (movie: VodItem, detail?: VodDetailResponse | null) => void;
  onToggleFavorite: (movie: VodItem) => void;
  onToggleWatched: (movie: VodItem, detail?: VodDetailResponse | null) => void;
  onPlayOffline: (task: DownloadTask) => void;
}

export const MoviesView: React.FC<MoviesViewProps> = ({
  playlist,
  categories,
  movies,
  favoriteIds,
  searchQuery,
  historyByKey,
  findOfflineFile,
  hiddenCategoryIds,
  parentalUnlocked,
  autoHideAdultCategories,
  hasTmdbKey = false,
  initialMovie = null,
  onConsumeInitialMovie,
  onToggleHideCategory,
  onPlayMovie,
  onDownloadMovie,
  onToggleFavorite,
  onToggleWatched,
  onPlayOffline
}) => {
  const [selectedCat, setSelectedCat] = useState<string>('ALL');
  const [catFilter, setCatFilter] = useState('');
  const [sortBy, setSortBy] = useState<'default' | 'name' | 'rating' | 'recent'>('recent');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [minRating, setMinRating] = useState<number>(0);
  const [visibleCount, setVisibleCount] = useState(60);

  const [selectedMovie, setSelectedMovie] = useState<VodItem | null>(null);
  const [detail, setDetail] = useState<VodDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [tmdbDetails, setTmdbDetails] = useState<TmdbDetails | null>(null);
  const [showTrailer, setShowTrailer] = useState(false);

  useEffect(() => {
    if (initialMovie) {
      setSelectedMovie(initialMovie);
      onConsumeInitialMovie?.();
    }
  }, [initialMovie, onConsumeInitialMovie]);

  const restrictedCategoryIds = useMemo(() => {
    const set = new Set<string>();
    if (parentalUnlocked) return set;
    for (const c of categories) {
      const cid = String(c.category_id);
      if (hiddenCategoryIds.has(cid) || (autoHideAdultCategories && isAdultCategoryName(c.category_name))) {
        set.add(cid);
      }
    }
    return set;
  }, [categories, hiddenCategoryIds, parentalUnlocked, autoHideAdultCategories]);

  const countsByCat = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of movies) {
      const cid = String(m.category_id || '');
      map.set(cid, (map.get(cid) || 0) + 1);
    }
    return map;
  }, [movies]);

  const catNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) {
      map.set(String(c.category_id), c.category_name);
    }
    return map;
  }, [categories]);

  const category4k = useMemo(
    () => categories.find((c) => /4k|uhd/i.test(c.category_name)),
    [categories]
  );
  const category2026 = useMemo(
    () => categories.filter((c) => /2026/i.test(c.category_name)),
    [categories]
  );
  const categoryBoxOffice = useMemo(
    () => categories.find((c) => /box office|بوكس/i.test(c.category_name)),
    [categories]
  );

  const availableYears = useMemo(() => {
    const set = new Set<string>();
    for (const m of movies) {
      const y = extractYearFromTitle(m.name);
      if (y) set.add(y);
    }
    return Array.from(set).sort((a, b) => Number(b) - Number(a)).slice(0, 40);
  }, [movies]);

  const filteredCategories = useMemo(() => {
    const q = normalizeSearchText(catFilter);
    return categories.filter((c) => {
      if (restrictedCategoryIds.has(String(c.category_id))) return false;
      if (q && !normalizeSearchText(c.category_name).includes(q)) return false;
      return true;
    });
  }, [categories, catFilter, restrictedCategoryIds]);

  const filteredMovies = useMemo(() => {
    const q = normalizeSearchText(searchQuery);
    const list = movies.filter((m) => {
      const cid = String(m.category_id || '');
      if (restrictedCategoryIds.has(cid)) return false;
      if (!parentalUnlocked && autoHideAdultCategories && isAdultCategoryName(m.name)) return false;
      if (selectedCat === 'FAV' && !favoriteIds.has(String(m.stream_id))) return false;
      if (selectedCat !== 'ALL' && selectedCat !== 'FAV' && cid !== selectedCat) return false;
      if (yearFilter !== 'ALL' && extractYearFromTitle(m.name) !== yearFilter) return false;
      if (minRating > 0 && Number(m.rating || 0) < minRating) return false;
      if (q) {
        const catName = catNameById.get(cid) || '';
        const matchName = normalizeSearchText(m.name).includes(q);
        const matchCat = normalizeSearchText(catName).includes(q);
        if (!matchName && !matchCat) return false;
      }
      return true;
    });

    if (sortBy === 'name') {
      return [...list].sort((a, b) => a.name.localeCompare(b.name));
    }
    if (sortBy === 'rating') {
      return [...list].sort((a, b) => Number(b.rating || 0) - Number(a.rating || 0));
    }
    if (sortBy === 'recent') {
      return [...list].sort((a, b) => Number(b.added || 0) - Number(a.added || 0));
    }
    return list;
  }, [
    movies,
    selectedCat,
    favoriteIds,
    searchQuery,
    sortBy,
    yearFilter,
    minRating,
    restrictedCategoryIds,
    parentalUnlocked,
    autoHideAdultCategories
  ]);

  useEffect(() => {
    setVisibleCount(60);
  }, [selectedCat, searchQuery, sortBy, yearFilter, minRating, playlist.id]);

  useEffect(() => {
    if (!selectedMovie || playlist.type !== 'xtream') {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetail(null);
    setTmdbDetails(null);
    setShowTrailer(false);

    if (hasTmdbKey) {
      window.iptvAPI
        .getTmdbDetails({
          mediaType: 'movie',
          title: selectedMovie.name,
          year: extractYearFromTitle(selectedMovie.name)
        })
        .then((t) => {
          if (!cancelled && t) setTmdbDetails(t);
        })
        .catch(() => {});
    }

    window.iptvAPI
      .getVodInfo(playlist.id, selectedMovie.stream_id)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedMovie, playlist.id, playlist.type]);

  const visibleMovies = filteredMovies.slice(0, visibleCount);

  const selectedStreamUrl = selectedMovie
    ? buildClientStreamUrl(playlist, 'vod', {
        ...selectedMovie,
        container_extension: detail?.movie_data?.container_extension || selectedMovie.container_extension || 'mp4'
      })
    : '';
  const selectedOfflineTask = selectedMovie
    ? findOfflineFile(selectedMovie.name, selectedStreamUrl)
    : undefined;
  const selectedHist = selectedMovie ? historyByKey.get(`vod:${selectedMovie.stream_id}`) : undefined;
  const trailerKey =
    tmdbDetails?.trailerKey || extractYoutubeId(detail?.info?.youtube_trailer);
  const resolvedBackdrop =
    tmdbDetails?.backdropUrl || detail?.info?.backdrop_path?.[0] || '';

  return (
    <div className="catalog-layout">
      <aside className="category-rail">
        <div className="category-search">
          <input
            type="text"
            placeholder="Filter genres..."
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
          />
        </div>
        <div className="category-list">
          <button
            type="button"
            className={`cat-btn ${selectedCat === 'ALL' ? 'active' : ''}`}
            onClick={() => setSelectedCat('ALL')}
          >
            <span className="cat-name">All Movies</span>
            <span className="cat-count">{filteredMovies.length}</span>
          </button>
          <button
            type="button"
            className={`cat-btn ${selectedCat === 'FAV' ? 'active' : ''}`}
            onClick={() => setSelectedCat('FAV')}
          >
            <span className="cat-name">Favorites</span>
            <span className="cat-count">{favoriteIds.size}</span>
          </button>
          {filteredCategories.map((cat) => {
            const cid = String(cat.category_id);
            const isHidden = hiddenCategoryIds.has(cid);
            return (
              <div key={cid} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className={`cat-btn ${selectedCat === cid ? 'active' : ''}`}
                  style={{ flex: 1, minWidth: 0 }}
                  onClick={() => setSelectedCat(cid)}
                >
                  <span className="cat-name">{cat.category_name}</span>
                  <span className="cat-count">{countsByCat.get(cid) || 0}</span>
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 26, height: 26, flexShrink: 0 }}
                  title={isHidden ? 'Unhide genre' : 'Hide genre (Parental)'}
                  onClick={() => onToggleHideCategory(cid, cat.category_name)}
                >
                  {isHidden ? <Eye size={13} color="var(--accent)" /> : <EyeOff size={13} />}
                </button>
              </div>
            );
          })}
        </div>
      </aside>

      <div className="catalog-main">
        <div className="view-header">
          <div>
            <div className="view-title">
              <Film size={20} color="var(--accent)" />
              <span>Movies (VOD)</span>
            </div>
            <div className="view-subtitle">
              Showing {visibleMovies.length.toLocaleString()} of {filteredMovies.length.toLocaleString()} titles
            </div>
          </div>

          <div className="view-actions">
            {availableYears.length > 0 && (
              <select
                className="select-input"
                style={{ width: 'auto', minWidth: 105 }}
                value={yearFilter}
                onChange={(e) => setYearFilter(e.target.value)}
              >
                <option value="ALL">All Years</option>
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            )}
            <select
              className="select-input"
              style={{ width: 'auto', minWidth: 115 }}
              value={String(minRating)}
              onChange={(e) => setMinRating(Number(e.target.value))}
            >
              <option value="0">All Ratings</option>
              <option value="6">Rating 6+</option>
              <option value="7">Rating 7+</option>
              <option value="8">Rating 8+</option>
            </select>
            <select
              className="select-input"
              style={{ width: 'auto', minWidth: 145 }}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'default' | 'name' | 'rating' | 'recent')}
            >
              <option value="recent">Sort: Recently Added</option>
              <option value="default">Sort: Default</option>
              <option value="rating">Sort: Highest Rated</option>
              <option value="name">Sort: A to Z</option>
            </select>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '0 0 10px 0' }}>
          <button
            type="button"
            className={`btn btn-sm ${selectedCat === 'ALL' && sortBy === 'recent' ? 'btn-primary' : ''}`}
            onClick={() => {
              setSelectedCat('ALL');
              setSortBy('recent');
              setYearFilter('ALL');
            }}
          >
            🔥 Recently Added
          </button>
          {category4k && (
            <button
              type="button"
              className={`btn btn-sm ${selectedCat === String(category4k.category_id) ? 'btn-primary' : ''}`}
              onClick={() => {
                setSelectedCat(String(category4k.category_id));
                setYearFilter('ALL');
              }}
            >
              💎 4K Ultra HD ({countsByCat.get(String(category4k.category_id)) || 0})
            </button>
          )}
          {category2026.length > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${category2026.some((c) => selectedCat === String(c.category_id)) ? 'btn-primary' : ''}`}
              onClick={() => {
                setSelectedCat(String(category2026[0].category_id));
                setYearFilter('ALL');
              }}
            >
              ✨ 2026 Cinema ({category2026.reduce((acc, c) => acc + (countsByCat.get(String(c.category_id)) || 0), 0)})
            </button>
          )}
          {categoryBoxOffice && (
            <button
              type="button"
              className={`btn btn-sm ${selectedCat === String(categoryBoxOffice.category_id) ? 'btn-primary' : ''}`}
              onClick={() => {
                setSelectedCat(String(categoryBoxOffice.category_id));
                setYearFilter('ALL');
              }}
            >
              🍿 Box Office
            </button>
          )}
        </div>

        <div className="scroll-area">
          {filteredMovies.length === 0 ? (
            <div className="empty-state">
              <Film size={36} />
              <div style={{ fontWeight: 600 }}>No movies match your filter</div>
            </div>
          ) : (
            <>
              <div className="poster-grid">
                {visibleMovies.map((movie, idx) => {
                  const idStr = String(movie.stream_id);
                  const isFav = favoriteIds.has(idStr);
                  const hist = historyByKey.get(`vod:${idStr}`);
                  const streamUrl = buildClientStreamUrl(playlist, 'vod', movie);
                  const offlineTask = findOfflineFile(movie.name, streamUrl);
                  const pct =
                    hist?.durationSec && hist.durationSec > 0 && hist.progressSec
                      ? Math.min(100, Math.round((hist.progressSec / hist.durationSec) * 100))
                      : 0;

                  return (
                    <div
                      key={`${idStr}-${idx}`}
                      className="poster-card"
                      tabIndex={0}
                      onClick={() => setSelectedMovie(movie)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') setSelectedMovie(movie);
                      }}
                    >
                      <div className="poster-thumb">
                        {movie.stream_icon ? (
                          <img
                            src={movie.stream_icon}
                            alt=""
                            loading="lazy"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        ) : (
                          <Film size={32} />
                        )}

                        {offlineTask && (
                          <div className="offline-badge">
                            <HardDrive size={10} style={{ display: 'inline', marginRight: 3 }} />
                            Offline
                          </div>
                        )}

                        {movie.rating && Number(movie.rating) > 0 && (
                          <div className="rating-badge">
                            <Star size={11} fill="currentColor" />
                            <span>{Number(movie.rating).toFixed(1)}</span>
                          </div>
                        )}

                        {hist?.watched && (
                          <div className="watched-badge">
                            <CheckCircle2 size={11} />
                            Watched
                          </div>
                        )}

                        <div className="poster-overlay">
                          <button
                            type="button"
                            className="icon-btn"
                            title={offlineTask ? 'Play Offline Copy' : 'Play Movie'}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (offlineTask) onPlayOffline(offlineTask);
                              else onPlayMovie(movie);
                            }}
                          >
                            <Play size={14} fill="currentColor" />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            title="Download Movie"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDownloadMovie(movie);
                            }}
                          >
                            <Download size={14} />
                          </button>
                          <button
                            type="button"
                            className={`icon-btn ${isFav ? 'fav-active' : ''}`}
                            title={isFav ? 'Remove favorite' : 'Add to favorites'}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(movie);
                            }}
                          >
                            <Heart size={14} fill={isFav ? 'currentColor' : 'none'} />
                          </button>
                        </div>

                        {pct > 0 && !hist?.watched && (
                          <div className="card-progress-bar">
                            <div style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </div>

                      <div className="poster-body">
                        <div className="poster-title" title={movie.name}>
                          {movie.name}
                        </div>
                        <div className="poster-sub">
                          {(movie.container_extension || 'MP4').toUpperCase()}
                          {extractYearFromTitle(movie.name) ? ` • ${extractYearFromTitle(movie.name)}` : ''}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {visibleCount < filteredMovies.length && (
                <div className="load-more-bar">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setVisibleCount((c) => c + 60)}
                  >
                    Load More ({(filteredMovies.length - visibleCount).toLocaleString()} remaining)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {selectedMovie && (
        <div className="modal-backdrop" onClick={() => setSelectedMovie(null)}>
          <div className="modal-card modal-card-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Film size={18} color="var(--accent)" />
                <span style={{ fontWeight: 700, fontSize: 16 }}>{selectedMovie.name}</span>
              </div>
              <button type="button" className="icon-btn" onClick={() => setSelectedMovie(null)}>
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              <div className={resolvedBackdrop ? 'tmdb-backdrop-hero' : ''}>
                {resolvedBackdrop && (
                  <img
                    src={resolvedBackdrop}
                    alt=""
                    className="tmdb-backdrop-img"
                    onError={(e) => (e.currentTarget.style.display = 'none')}
                  />
                )}
                <div className="detail-hero" style={{ position: 'relative', zIndex: 2, padding: resolvedBackdrop ? 16 : 0 }}>
                  <div className="detail-poster">
                    {tmdbDetails?.posterUrl || detail?.info?.movie_image || selectedMovie.stream_icon ? (
                      <img src={detail?.info?.movie_image || tmdbDetails?.posterUrl || selectedMovie.stream_icon} alt="" />
                    ) : null}
                  </div>

                  <div className="detail-info">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <h2 style={{ margin: 0, fontSize: 21 }}>{selectedMovie.name}</h2>
                      {tmdbDetails && (
                        <span className="badge badge-indigo">
                          <Sparkles size={11} style={{ marginRight: 4 }} />
                          TMDB Verified
                        </span>
                      )}
                    </div>

                    <div className="tag-row">
                      {(detail?.info?.releasedate || tmdbDetails?.releaseDate) && (
                        <span className="chip">{detail?.info?.releasedate || tmdbDetails?.releaseDate}</span>
                      )}
                      {(detail?.info?.duration || tmdbDetails?.runtimeMin) && (
                        <span className="chip">
                          {detail?.info?.duration || `${tmdbDetails?.runtimeMin} min`}
                        </span>
                      )}
                      {(detail?.info?.genre || (tmdbDetails?.genres?.length ? tmdbDetails.genres.join(', ') : '')) && (
                        <span className="chip">
                          {detail?.info?.genre || tmdbDetails?.genres.join(', ')}
                        </span>
                      )}
                      {(tmdbDetails?.voteAverage || detail?.info?.rating || selectedMovie.rating) && (
                        <span className="chip">
                          ★ {tmdbDetails?.voteAverage || detail?.info?.rating || selectedMovie.rating}
                        </span>
                      )}
                      <span className="chip">
                        {(detail?.movie_data?.container_extension || selectedMovie.container_extension || 'MP4').toUpperCase()}
                      </span>
                      {selectedOfflineTask && (
                        <span className="chip" style={{ color: '#6ee7b7', background: 'rgba(16,185,129,0.16)' }}>
                          Downloaded Offline
                        </span>
                      )}
                    </div>

                    {detailLoading ? (
                      <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading movie metadata...</p>
                    ) : (
                      <p style={{ color: 'var(--text-secondary)', fontSize: 13.5, lineHeight: 1.55, margin: '8px 0 16px' }}>
                        {detail?.info?.plot || tmdbDetails?.overview || 'Click Play Movie to start streaming immediately or Download to watch offline.'}
                      </p>
                    )}

                    {detail?.info?.cast && !tmdbDetails?.cast?.length && (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 14 }}>
                        <strong>Cast:</strong> {detail.info.cast}
                      </div>
                    )}

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      {selectedOfflineTask && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ background: 'linear-gradient(135deg, #10b981, #059669)', color: '#fff' }}
                          onClick={() => {
                            onPlayOffline(selectedOfflineTask);
                            setSelectedMovie(null);
                          }}
                        >
                          <HardDrive size={15} />
                          Play Offline
                        </button>
                      )}

                      <button
                        type="button"
                        className={selectedOfflineTask ? 'btn' : 'btn btn-primary'}
                        onClick={() => {
                          onPlayMovie(selectedMovie, detail);
                          setSelectedMovie(null);
                        }}
                      >
                        <Play size={15} fill="currentColor" />
                        {selectedHist?.progressSec && selectedHist.progressSec > 10 && !selectedHist.watched
                          ? 'Resume Movie'
                          : 'Play Stream'}
                      </button>

                      {trailerKey && (
                        <button type="button" className="btn btn-indigo" onClick={() => setShowTrailer((v) => !v)}>
                          <Video size={15} />
                          {showTrailer ? 'Hide Trailer' : 'Watch Trailer'}
                        </button>
                      )}

                      <button
                        type="button"
                        className="btn"
                        onClick={() => onDownloadMovie(selectedMovie, detail)}
                      >
                        <Download size={15} />
                        Download
                      </button>

                      <button
                        type="button"
                        className={`btn ${selectedHist?.watched ? 'btn-primary' : ''}`}
                        onClick={() => onToggleWatched(selectedMovie, detail)}
                      >
                        <CheckCircle2 size={15} />
                        {selectedHist?.watched ? 'Watched' : 'Mark Watched'}
                      </button>

                      <button
                        type="button"
                        className="btn"
                        onClick={() => onToggleFavorite(selectedMovie)}
                      >
                        <Heart
                          size={15}
                          color={favoriteIds.has(String(selectedMovie.stream_id)) ? '#fb7185' : undefined}
                          fill={favoriteIds.has(String(selectedMovie.stream_id)) ? '#fb7185' : 'none'}
                        />
                        {favoriteIds.has(String(selectedMovie.stream_id)) ? 'Favorited' : 'Favorite'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {showTrailer && trailerKey && (
                <div style={{ marginBottom: 16, borderRadius: 12, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.12)', background: '#000' }}>
                  <iframe
                    src={`https://www.youtube.com/embed/${trailerKey}?autoplay=1`}
                    title="Movie Trailer"
                    style={{ width: '100%', height: 340, border: 'none', display: 'block' }}
                    allow="autoplay; encrypted-media; picture-in-picture"
                    allowFullScreen
                  />
                </div>
              )}

              {tmdbDetails && tmdbDetails.cast.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Top Cast</div>
                  <div className="cast-strip">
                    {tmdbDetails.cast.map((actor) => (
                      <div key={`${actor.name}_${actor.character}`} className="cast-card">
                        {actor.profileUrl ? (
                          <img src={actor.profileUrl} alt="" />
                        ) : (
                          <div style={{ width: 62, height: 62, borderRadius: 999, background: 'rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700 }}>
                            {actor.name[0]}
                          </div>
                        )}
                        <div style={{ fontWeight: 700, color: '#f1f5f9', lineHeight: 1.2 }}>{actor.name}</div>
                        {actor.character && (
                          <div style={{ color: 'var(--text-muted)', fontSize: 10, lineHeight: 1.2 }}>{actor.character}</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tmdbDetails && tmdbDetails.similar.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Similar Recommendations</div>
                  <div className="home-shelf-row">
                    {tmdbDetails.similar.map((sim) => {
                      const inLib = movies.find(
                        (m) => normalizeSearchText(m.name).includes(normalizeSearchText(sim.title))
                      );
                      return (
                        <div
                          key={sim.id}
                          className="home-card"
                          style={{ flex: '0 0 118px', cursor: inLib ? 'pointer' : 'default' }}
                          onClick={() => {
                            if (inLib) setSelectedMovie(inLib);
                          }}
                          title={inLib ? `Open ${inLib.name} in library` : sim.title}
                        >
                          <div style={{ aspectRatio: '2 / 3', background: '#0b1120', position: 'relative' }}>
                            {sim.posterUrl && (
                              <img src={sim.posterUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            )}
                            {inLib && (
                              <span className="badge badge-indigo" style={{ position: 'absolute', bottom: 4, left: 4, fontSize: 9 }}>
                                In Library
                              </span>
                            )}
                          </div>
                          <div style={{ padding: '6px 8px', fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {sim.title}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
