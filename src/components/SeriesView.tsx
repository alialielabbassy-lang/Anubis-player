import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clapperboard,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  Heart,
  Play,
  Sparkles,
  Star,
  Video,
  X
} from 'lucide-react';
import {
  Category,
  DownloadTask,
  HistoryEntry,
  Playlist,
  SeriesEpisode,
  SeriesInfoResponse,
  SeriesItem,
  TmdbDetails,
  buildClientStreamUrl,
  extractYearFromTitle,
  formatDuration,
  getHistoryResumeTime,
  isAdultCategoryName,
  normalizeSearchText,
  normalizeSeriesDetails,
  normalizeSeriesSearch
} from '../types/iptv';

function extractYoutubeId(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const m = /(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/.exec(trimmed);
  return m ? m[1] : '';
}

interface SeriesViewProps {
  playlist: Playlist;
  categories: Category[];
  seriesList: SeriesItem[];
  favoriteIds: Set<string>;
  searchQuery: string;
  historyByKey: Map<string, HistoryEntry>;
  findOfflineFile: (title: string, streamUrl?: string) => DownloadTask | undefined;
  hiddenCategoryIds: Set<string>;
  parentalUnlocked: boolean;
  autoHideAdultCategories: boolean;
  hasTmdbKey?: boolean;
  initialSeries?: SeriesItem | null;
  initialEpisodeId?: string;
  onConsumeInitialSeries?: () => void;
  onToggleHideCategory: (categoryId: string, categoryName: string) => void;
  onPlayEpisode: (
    series: SeriesItem,
    seasonKey: string,
    episode: SeriesEpisode,
    orderedQueue?: Array<{ seasonKey: string; ep: SeriesEpisode }>,
    offlineTask?: DownloadTask,
    startAtSec?: number
  ) => void;
  onDownloadEpisode: (series: SeriesItem, seasonKey: string, episode: SeriesEpisode) => void;
  onDownloadSeason: (series: SeriesItem, seasonKey: string, episodes: SeriesEpisode[]) => void;
  onToggleFavorite: (series: SeriesItem) => void;
  onToggleEpisodeWatched: (series: SeriesItem, seasonKey: string, episode: SeriesEpisode) => void;
}

export const SeriesView: React.FC<SeriesViewProps> = ({
  playlist,
  categories,
  seriesList,
  favoriteIds,
  searchQuery,
  historyByKey,
  findOfflineFile,
  hiddenCategoryIds,
  parentalUnlocked,
  autoHideAdultCategories,
  hasTmdbKey = false,
  initialSeries = null,
  initialEpisodeId,
  onConsumeInitialSeries,
  onToggleHideCategory,
  onPlayEpisode,
  onDownloadEpisode,
  onDownloadSeason,
  onToggleFavorite,
  onToggleEpisodeWatched,
}) => {
  const [selectedCat, setSelectedCat] = useState<string>('ALL');
  const [catFilter, setCatFilter] = useState('');
  const [sortBy, setSortBy] = useState<'default' | 'name' | 'rating' | 'recent'>('recent');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [visibleCount, setVisibleCount] = useState(60);
  const isSearching = Boolean(normalizeSeriesSearch(searchQuery));

  useEffect(() => {
    if (isSearching) {
      setSelectedCat('ALL');
      setYearFilter('ALL');
    }
  }, [isSearching]);

  const [selectedSeries, setSelectedSeries] = useState<SeriesItem | null>(null);
  const [seriesInfo, setSeriesInfo] = useState<SeriesInfoResponse | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [activeSeason, setActiveSeason] = useState<string>('');
  const [episodeToReveal, setEpisodeToReveal] = useState<string>();
  const [tmdbDetails, setTmdbDetails] = useState<TmdbDetails | null>(null);
  const [showTrailer, setShowTrailer] = useState(false);

  useEffect(() => {
    if (initialSeries) {
      setSelectedSeries({ ...initialSeries });
      setEpisodeToReveal(initialEpisodeId);
      onConsumeInitialSeries?.();
    }
  }, [initialSeries, initialEpisodeId, onConsumeInitialSeries]);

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
    for (const s of seriesList) {
      const cid = String(s.category_id || '');
      map.set(cid, (map.get(cid) || 0) + 1);
    }
    return map;
  }, [seriesList]);

  const catNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) {
      map.set(String(c.category_id), c.category_name);
    }
    return map;
  }, [categories]);

  const availableYears = useMemo(() => {
    const set = new Set<string>();
    for (const s of seriesList) {
      const y = extractYearFromTitle(s.name, s.releaseDate);
      if (y) set.add(y);
    }
    return Array.from(set).sort((a, b) => Number(b) - Number(a)).slice(0, 40);
  }, [seriesList]);

  const filteredCategories = useMemo(() => {
    const q = normalizeSearchText(catFilter);
    return categories.filter((c) => {
      if (restrictedCategoryIds.has(String(c.category_id))) return false;
      if (q && !normalizeSearchText(c.category_name).includes(q)) return false;
      return true;
    });
  }, [categories, catFilter, restrictedCategoryIds]);

  const filteredSeries = useMemo(() => {
    const q = normalizeSeriesSearch(searchQuery);
    const list = seriesList.filter((s) => {
      const cid = String(s.category_id || '');
      if (restrictedCategoryIds.has(cid)) return false;
      if (!parentalUnlocked && autoHideAdultCategories && isAdultCategoryName(s.name)) return false;
      if (selectedCat === 'FAV' && !favoriteIds.has(String(s.series_id))) return false;
      if (selectedCat !== 'ALL' && selectedCat !== 'FAV' && cid !== selectedCat) return false;
      if (yearFilter !== 'ALL' && extractYearFromTitle(s.name, s.releaseDate) !== yearFilter) return false;
      if (q) {
        const catName = catNameById.get(cid) || '';
        const matchName = normalizeSeriesSearch(s.name).includes(q);
        const matchCat = normalizeSeriesSearch(catName).includes(q);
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
      return [...list].sort((a, b) => Number(b.last_modified || 0) - Number(a.last_modified || 0));
    }
    return list;
  }, [
    seriesList,
    selectedCat,
    favoriteIds,
    searchQuery,
    sortBy,
    yearFilter,
    restrictedCategoryIds,
    parentalUnlocked,
    autoHideAdultCategories,
    catNameById
  ]);

  useEffect(() => {
    setVisibleCount(60);
  }, [selectedCat, searchQuery, sortBy, yearFilter, playlist.id]);

  useEffect(() => {
    if (!selectedSeries || playlist.type !== 'xtream') {
      setSeriesInfo(null);
      setActiveSeason('');
      return;
    }
    let cancelled = false;
    setLoadingInfo(true);
    setSeriesInfo(null);
    setTmdbDetails(null);
    setShowTrailer(false);

    if (hasTmdbKey) {
      window.iptvAPI
        .getTmdbDetails({
          mediaType: 'tv',
          title: selectedSeries.name,
          year: extractYearFromTitle(selectedSeries.name, selectedSeries.releaseDate)
        })
        .then((t) => {
          if (!cancelled && t) setTmdbDetails(t);
        })
        .catch(() => {});
    }

    window.iptvAPI
      .getSeriesInfo(playlist.id, selectedSeries.series_id)
      .then((rawInfo) => {
        if (cancelled) return;
        const info = normalizeSeriesDetails(rawInfo);
        setSeriesInfo(info);
        const seasonKeys = Object.keys(info?.episodes || {}).sort((a, b) => Number(a) - Number(b));
        const matchingSeason = episodeToReveal && seasonKeys.find((season) =>
          info?.episodes?.[season]?.some((episode) => String(episode.id) === episodeToReveal)
        );
        setActiveSeason(matchingSeason || seasonKeys[0] || '');
      })
      .catch(() => {
        if (!cancelled) setSeriesInfo(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingInfo(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSeries, episodeToReveal, playlist.id, playlist.type]);

  const seasonKeys = useMemo(() => {
    if (!seriesInfo?.episodes) return [];
    return Object.keys(seriesInfo.episodes).sort((a, b) => Number(a) - Number(b));
  }, [seriesInfo]);

  const orderedQueue = useMemo(() => {
    if (!seriesInfo?.episodes) return [];
    const queue: Array<{ seasonKey: string; ep: SeriesEpisode }> = [];
    for (const sk of seasonKeys) {
      for (const ep of seriesInfo.episodes[sk] || []) {
        queue.push({ seasonKey: sk, ep });
      }
    }
    return queue;
  }, [seriesInfo, seasonKeys]);

  const currentEpisodes: SeriesEpisode[] = useMemo(() => {
    if (!seriesInfo?.episodes || !activeSeason) return [];
    return seriesInfo.episodes[activeSeason] || [];
  }, [seriesInfo, activeSeason]);

  const seasonWatchedCount = useMemo(() => {
    let count = 0;
    for (const ep of currentEpisodes) {
      if (historyByKey.get(`series:${ep.id}`)?.watched) count += 1;
    }
    return count;
  }, [currentEpisodes, historyByKey]);

  const visibleSeries = filteredSeries.slice(0, visibleCount);

  return (
    <div className="catalog-layout">
      <aside className="category-rail">
        <div className="category-search">
          <input
            type="text"
            placeholder="Search categories…"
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
            <span className="cat-name">All Series</span>
            <span className="cat-count">{filteredSeries.length}</span>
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
              <Clapperboard size={20} color="var(--accent)" />
              <span>TV Series</span>
            </div>
            <div className="view-subtitle">
              Showing {visibleSeries.length.toLocaleString()} of {filteredSeries.length.toLocaleString()} shows
            </div>
          </div>

          <div className="view-actions">
            {availableYears.length > 0 && (
              <select
                className="select-input"
                style={{ width: 'auto', minWidth: 110 }}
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
              style={{ width: 'auto', minWidth: 145 }}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'default' | 'name' | 'rating' | 'recent')}
            >
              <option value="recent">Sort: Recently Updated</option>
              <option value="default">Sort: Default</option>
              <option value="rating">Sort: Highest Rated</option>
              <option value="name">Sort: A to Z</option>
            </select>
          </div>
        </div>

        <div className="scroll-area">
          {filteredSeries.length === 0 ? (
            <div className="empty-state">
              <Clapperboard size={36} />
              <div style={{ fontWeight: 600 }}>No series match your filter</div>
            </div>
          ) : (
            <>
              <div className="poster-grid">
                {visibleSeries.map((series, idx) => {
                  const idStr = String(series.series_id);
                  const isFav = favoriteIds.has(idStr);
                  return (
                    <div
                      key={`${idStr}-${idx}`}
                      className="poster-card"
                      tabIndex={0}
                      onClick={() => {
                        setEpisodeToReveal(undefined);
                        setSelectedSeries(series);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') setSelectedSeries(series);
                      }}
                    >
                      <div className="poster-thumb">
                        {series.cover ? (
                          <img
                            src={series.cover}
                            alt=""
                            loading="lazy"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        ) : (
                          <Clapperboard size={32} />
                        )}

                        {series.rating && Number(series.rating) > 0 && (
                          <div className="rating-badge">
                            <Star size={11} fill="currentColor" />
                            <span>{Number(series.rating).toFixed(1)}</span>
                          </div>
                        )}

                        <div className="poster-overlay">
                          <button
                            type="button"
                            className="icon-btn"
                            title="View seasons & episodes"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedSeries(series);
                            }}
                          >
                            <Play size={14} fill="currentColor" />
                          </button>
                          <button
                            type="button"
                            className={`icon-btn ${isFav ? 'fav-active' : ''}`}
                            title={isFav ? 'Remove favorite' : 'Add to favorites'}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(series);
                            }}
                          >
                            <Heart size={14} fill={isFav ? 'currentColor' : 'none'} />
                          </button>
                        </div>
                      </div>

                      <div className="poster-body">
                        <div className="poster-title" title={series.name}>
                          {series.name}
                        </div>
                        <div className="poster-sub">
                          {series.genre || series.releaseDate || 'Series'}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {visibleCount < filteredSeries.length && (
                <div className="load-more-bar">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setVisibleCount((c) => c + 60)}
                  >
                    Load More ({(filteredSeries.length - visibleCount).toLocaleString()} remaining)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {selectedSeries && (
        <div className="modal-backdrop" onClick={() => { setEpisodeToReveal(undefined); setSelectedSeries(null); }}>
          <div className="modal-card modal-card-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Clapperboard size={18} color="var(--accent)" />
                <span style={{ fontWeight: 700, fontSize: 16 }}>{selectedSeries.name}</span>
              </div>
              <button type="button" className="icon-btn" onClick={() => setSelectedSeries(null)}>
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              {(() => {
                const rawTrailer = (seriesInfo?.info as { youtube_trailer?: string } | undefined)?.youtube_trailer;
                const trailerKey = tmdbDetails?.trailerKey || extractYoutubeId(rawTrailer);
                const resolvedBackdrop = tmdbDetails?.backdropUrl || '';
                return (
                  <>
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
                          {seriesInfo?.info?.cover || tmdbDetails?.posterUrl || selectedSeries.cover ? (
                            <img src={seriesInfo?.info?.cover || tmdbDetails?.posterUrl || selectedSeries.cover} alt="" />
                          ) : null}
                        </div>

                        <div className="detail-info">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <h2 style={{ margin: 0, fontSize: 21 }}>{selectedSeries.name}</h2>
                            {tmdbDetails && (
                              <span className="badge badge-indigo">
                                <Sparkles size={11} style={{ marginRight: 4 }} />
                                TMDB Verified
                              </span>
                            )}
                          </div>

                          <div className="tag-row">
                            {(seriesInfo?.info?.releaseDate || selectedSeries.releaseDate || tmdbDetails?.releaseDate) && (
                              <span className="chip">{seriesInfo?.info?.releaseDate || selectedSeries.releaseDate || tmdbDetails?.releaseDate}</span>
                            )}
                            {(seriesInfo?.info?.genre || selectedSeries.genre || (tmdbDetails?.genres?.length ? tmdbDetails.genres.join(', ') : '')) && (
                              <span className="chip">{seriesInfo?.info?.genre || selectedSeries.genre || tmdbDetails?.genres.join(', ')}</span>
                            )}
                            {(tmdbDetails?.voteAverage || seriesInfo?.info?.rating || selectedSeries.rating) && (
                              <span className="chip">★ {tmdbDetails?.voteAverage || seriesInfo?.info?.rating || selectedSeries.rating}</span>
                            )}
                            {seasonKeys.length > 0 && <span className="chip">{seasonKeys.length} Seasons</span>}
                          </div>

                          <p style={{ color: 'var(--text-secondary)', fontSize: 13.5, lineHeight: 1.55, margin: '8px 0 12px' }}>
                            {seriesInfo?.info?.plot || selectedSeries.plot || tmdbDetails?.overview || 'Select a season and episode below to watch or download.'}
                          </p>

                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => onToggleFavorite(selectedSeries)}
                            >
                              <Heart
                                size={14}
                                color={favoriteIds.has(String(selectedSeries.series_id)) ? '#fb7185' : undefined}
                                fill={favoriteIds.has(String(selectedSeries.series_id)) ? '#fb7185' : 'none'}
                              />
                              {favoriteIds.has(String(selectedSeries.series_id)) ? 'Favorited Series' : 'Add to Favorites'}
                            </button>

                            {trailerKey && (
                              <button type="button" className="btn btn-sm btn-indigo" onClick={() => setShowTrailer((v) => !v)}>
                                <Video size={14} />
                                {showTrailer ? 'Hide Trailer' : 'Watch Trailer'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {showTrailer && trailerKey && (
                      <div style={{ marginBottom: 16, borderRadius: 12, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.12)', background: '#000' }}>
                        <iframe
                          src={`https://www.youtube.com/embed/${trailerKey}?autoplay=1`}
                          title="Series Trailer"
                          style={{ width: '100%', height: 320, border: 'none', display: 'block' }}
                          allow="autoplay; encrypted-media; picture-in-picture"
                          allowFullScreen
                        />
                      </div>
                    )}

                    {tmdbDetails && tmdbDetails.cast.length > 0 && (
                      <div style={{ marginBottom: 12 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Cast</div>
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
                  </>
                );
              })()}

              {loadingInfo ? (
                <div style={{ padding: '24px 0', color: 'var(--text-secondary)', fontSize: 13.5 }}>
                  Loading seasons and episodes from provider...
                </div>
              ) : seasonKeys.length === 0 ? (
                <div style={{ padding: '20px 0', color: 'var(--text-muted)', fontSize: 13 }}>
                  No episode list returned for this series.
                </div>
              ) : (
                <div style={{ marginTop: 18 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                    <div className="tabs" style={{ marginBottom: 0, flexWrap: 'wrap' }}>
                      {seasonKeys.map((sk) => (
                        <button
                          key={sk}
                          type="button"
                          className={`tab-btn ${activeSeason === sk ? 'active' : ''}`}
                          onClick={() => setActiveSeason(sk)}
                        >
                          Season {sk}
                        </button>
                      ))}
                    </div>

                    {currentEpisodes.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => onDownloadSeason(selectedSeries, activeSeason, currentEpisodes)}
                      >
                        <Download size={14} />
                        Download Season {activeSeason} ({currentEpisodes.length} eps)
                      </button>
                    )}
                  </div>

                  {currentEpisodes.length > 0 && (
                    <div style={{ marginTop: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                        <span>Season {activeSeason} Progress</span>
                        <span>
                          {seasonWatchedCount} / {currentEpisodes.length} episodes watched
                        </span>
                      </div>
                      <div className="progress-track">
                        <div
                          className="progress-fill completed"
                          style={{ width: `${Math.round((seasonWatchedCount / currentEpisodes.length) * 100)}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="episode-list">
                    {currentEpisodes.map((ep) => {
                      const hist = historyByKey.get(`series:${ep.id}`);
                      const resumeAt = getHistoryResumeTime(hist);
                      const epLabel = `S${String(activeSeason).padStart(2, '0')}E${String(ep.episode_num).padStart(2, '0')}`;
                      const epUrl = buildClientStreamUrl(playlist, 'series', ep);
                      const offlineTask = findOfflineFile(`${selectedSeries.name} ${epLabel} ${ep.title || ''}`, epUrl);
                      const pct =
                        hist?.durationSec && hist.durationSec > 0 && hist.progressSec
                          ? Math.min(100, Math.round((hist.progressSec / hist.durationSec) * 100))
                          : 0;

                      return (
                        <div key={String(ep.id)} className="episode-row" ref={String(ep.id) === episodeToReveal ? (row) => {
                          row?.scrollIntoView({ block: 'nearest' });
                        } : undefined}>
                          <div style={{ minWidth: 38, fontWeight: 700, color: 'var(--accent)', fontSize: 13 }}>
                            E{String(ep.episode_num).padStart(2, '0')}
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: 8 }}>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {ep.title || `Episode ${ep.episode_num}`}
                              </span>
                              {offlineTask && (
                                <span className="chip" style={{ padding: '1px 6px', fontSize: 10.5, color: '#6ee7b7', background: 'rgba(16,185,129,0.16)' }}>
                                  Saved Offline
                                </span>
                              )}
                              {hist?.watched && (
                                <span className="chip" style={{ padding: '1px 6px', fontSize: 10.5, color: '#6ee7b7', background: 'rgba(16,185,129,0.16)' }}>
                                  Watched
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                              {(ep.container_extension || 'MP4').toUpperCase()}
                              {ep.info?.duration ? ` • ${ep.info.duration}` : ''}
                              {pct > 0 && !hist?.watched ? ` • ${pct}% watched` : ''}
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                            <button
                              type="button"
                              className={`icon-btn ${hist?.watched ? 'fav-active' : ''}`}
                              style={hist?.watched ? { color: 'var(--success)', borderColor: 'rgba(16,185,129,0.5)' } : undefined}
                              title={hist?.watched ? 'Mark as unwatched' : 'Mark as watched'}
                              onClick={() => onToggleEpisodeWatched(selectedSeries, activeSeason, ep)}
                            >
                              <CheckCircle2 size={14} />
                            </button>

                            {resumeAt > 0 && (
                              <button type="button" className="btn btn-sm btn-primary" onClick={() => {
                                onPlayEpisode(selectedSeries, activeSeason, ep, orderedQueue, offlineTask, resumeAt);
                                setSelectedSeries(null);
                              }}>
                                Resume at {formatDuration(resumeAt)}
                              </button>
                            )}

                            {offlineTask && resumeAt === 0 && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ background: 'rgba(16,185,129,0.2)', borderColor: 'rgba(16,185,129,0.45)', color: '#6ee7b7' }}
                                onClick={() => {
                                  onPlayEpisode(selectedSeries, activeSeason, ep, orderedQueue, offlineTask);
                                  setSelectedSeries(null);
                                }}
                              >
                                <HardDrive size={13} />
                                Offline
                              </button>
                            )}

                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => {
                                onPlayEpisode(selectedSeries, activeSeason, ep, orderedQueue, resumeAt > 0 ? offlineTask : undefined);
                                setSelectedSeries(null);
                              }}
                            >
                              <Play size={13} fill="currentColor" />
                              {resumeAt > 0 ? 'Play from beginning' : 'Play'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => onDownloadEpisode(selectedSeries, activeSeason, ep)}
                              title="Download Episode"
                            >
                              <Download size={13} />
                            </button>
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
