import React, { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Film,
  Flame,
  Grid,
  Play,
  QrCode,
  Radio,
  Sparkles,
  Star,
  Tv
} from 'lucide-react';
import {
  CatalogData,
  EpgListing,
  FavoritesMap,
  HistoryEntry,
  LiveStream,
  NavTab,
  SeriesItem,
  VodItem,
  extractYearFromTitle,
  formatDuration
} from '../types/iptv';

interface HomeViewProps {
  catalog: CatalogData | null;
  history: HistoryEntry[];
  favorites: FavoritesMap;
  xmltvMap: Record<string, EpgListing[]>;
  hasTmdbKey?: boolean;
  onPlayHistory: (entry: HistoryEntry) => void;
  onPlayChannel: (ch: LiveStream) => void;
  onSelectMovie: (vod: VodItem) => void;
  onSelectSeries: (series: SeriesItem) => void;
  onNavigate: (tab: NavTab) => void;
  onOpenMultiScreen: () => void;
  onOpenSync: () => void;
}

const SPORTS_REGEX = /\b(vs\.?|v\.|match|league|premier|champions|laliga|la liga|serie a|bundesliga|nba|ufc|nfl|f1|formula|tennis|football|soccer|cricket|golf|sport|sports|bein|espn|sky sports|dazn|ssc|ad sports|kora|derby|cup)\b/i;

export const HomeView: React.FC<HomeViewProps> = ({
  catalog,
  history,
  favorites,
  xmltvMap,
  hasTmdbKey,
  onPlayHistory,
  onPlayChannel,
  onSelectMovie,
  onSelectSeries,
  onNavigate,
  onOpenMultiScreen,
  onOpenSync
}) => {
  const [heroBackdrop, setHeroBackdrop] = useState<string>('');
  const [heroOverview, setHeroOverview] = useState<string>('');

  const continueWatching = useMemo(() => {
    return history
      .filter((h) => !h.watched && (h.progressSec || 0) >= 8 && h.mediaType !== 'live')
      .slice(0, 14);
  }, [history]);

  const recentMovies = useMemo(() => {
    const list = catalog?.vodStreams || [];
    return [...list]
      .sort((a, b) => Number(b.added || 0) - Number(a.added || 0))
      .slice(0, 20);
  }, [catalog]);

  const recentSeries = useMemo(() => {
    const list = catalog?.seriesList || [];
    return [...list]
      .sort((a, b) => Number(b.last_modified || 0) - Number(a.last_modified || 0))
      .slice(0, 20);
  }, [catalog]);

  const liveSportsNow = useMemo(() => {
    const channels = catalog?.liveStreams || [];
    if (!channels.length) return [];
    const nowSec = Date.now() / 1000;
    const catNames = new Map(
      (catalog?.liveCategories || []).map((c) => [c.category_id, c.category_name])
    );

    const matches: Array<{ channel: LiveStream; programTitle: string; isLiveEvent: boolean }> = [];
    for (const ch of channels) {
      const catName = catNames.get(ch.category_id || '') || '';
      const epgList = (ch.epg_channel_id && xmltvMap[ch.epg_channel_id]) || [];
      const currentProg = epgList.find((p) => {
        const s = p.start_timestamp ? Number(p.start_timestamp) : Date.parse(p.start || '') / 1000;
        const e = p.stop_timestamp ? Number(p.stop_timestamp) : Date.parse(p.end || '') / 1000;
        return Number.isFinite(s) && Number.isFinite(e) && nowSec >= s && nowSec <= e;
      });
      const progTitle = currentProg?.title || epgList[0]?.title || '';
      const epgHit = Boolean(progTitle && SPORTS_REGEX.test(progTitle));
      const chHit = SPORTS_REGEX.test(ch.name) || SPORTS_REGEX.test(catName);
      if (epgHit || chHit) {
        matches.push({
          channel: ch,
          programTitle: progTitle || catName || 'Live Sports Broadcast',
          isLiveEvent: epgHit
        });
      }
    }
    return matches
      .sort((a, b) => Number(b.isLiveEvent) - Number(a.isLiveEvent))
      .slice(0, 14);
  }, [catalog, xmltvMap]);

  const heroCandidate = useMemo(() => {
    if (continueWatching.length > 0) {
      return {
        kind: 'history' as const,
        title: continueWatching[0].title,
        subtitle: continueWatching[0].subtitle || 'Resume where you left off',
        poster: continueWatching[0].poster || '',
        rating: '',
        year: '',
        historyItem: continueWatching[0]
      };
    }
    if (recentMovies.length > 0) {
      const top =
        recentMovies.find((m) => Number(m.rating_5based || m.rating || 0) >= 3.5 && m.stream_icon) ||
        recentMovies[0];
      return {
        kind: 'vod' as const,
        title: top.name,
        subtitle: 'Featured Movie in Your Library',
        poster: top.stream_icon || '',
        rating: top.rating ? String(top.rating) : '',
        year: extractYearFromTitle(top.name),
        vodItem: top
      };
    }
    if (recentSeries.length > 0) {
      const top = recentSeries[0];
      return {
        kind: 'series' as const,
        title: top.name,
        subtitle: top.plot || 'Featured Series in Your Library',
        poster: top.cover || '',
        rating: top.rating ? String(top.rating) : '',
        year: extractYearFromTitle(top.name, top.releaseDate),
        seriesItem: top
      };
    }
    return null;
  }, [continueWatching, recentMovies, recentSeries]);

  useEffect(() => {
    let active = true;
    setHeroBackdrop('');
    setHeroOverview('');
    if (!hasTmdbKey || !heroCandidate) return;
    const mediaType =
      heroCandidate.kind === 'series' ||
      (heroCandidate.kind === 'history' && heroCandidate.historyItem.mediaType === 'series')
        ? 'tv'
        : 'movie';
    window.iptvAPI
      .getTmdbDetails({ mediaType, title: heroCandidate.title, year: heroCandidate.year })
      .then((res) => {
        if (!active || !res) return;
        if (res.backdropUrl) setHeroBackdrop(res.backdropUrl);
        if (res.overview) setHeroOverview(res.overview);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [hasTmdbKey, heroCandidate?.title, heroCandidate?.kind]);

  const favCount =
    (favorites.live?.length || 0) + (favorites.vod?.length || 0) + (favorites.series?.length || 0);

  return (
    <div className="home-view">
      {/* Hero Spotlight */}
      {heroCandidate ? (
        <div className="home-hero">
          {(heroBackdrop || heroCandidate.poster) && (
            <img
              src={heroBackdrop || heroCandidate.poster}
              alt=""
              className="home-hero-backdrop"
              onError={(e) => (e.currentTarget.style.display = 'none')}
            />
          )}
          <div className="home-hero-scrim" />
          <div className="home-hero-content">
            <div className="home-hero-badges">
              <span className="badge badge-indigo">
                <Sparkles size={11} style={{ marginRight: 4 }} />
                {heroCandidate.kind === 'history' ? 'Continue Watching' : 'Spotlight'}
              </span>
              {heroCandidate.rating && (
                <span className="badge">
                  <Star size={11} style={{ color: '#fbbf24', marginRight: 4 }} />
                  {heroCandidate.rating}
                </span>
              )}
              {heroCandidate.year && <span className="badge">{heroCandidate.year}</span>}
              <span className="badge">{catalog?.liveStreams.length || 0} Channels</span>
              <span className="badge">{favCount} Favorites</span>
            </div>

            <h1 className="home-hero-title">{heroCandidate.title}</h1>
            <p className="home-hero-sub">{heroOverview || heroCandidate.subtitle}</p>

            <div className="home-hero-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  if (heroCandidate.kind === 'history') onPlayHistory(heroCandidate.historyItem);
                  else if (heroCandidate.kind === 'vod') onSelectMovie(heroCandidate.vodItem);
                  else onSelectSeries(heroCandidate.seriesItem);
                }}
              >
                <Play size={16} />
                {heroCandidate.kind === 'history' ? 'Resume Now' : 'Watch / Details'}
              </button>
              <button type="button" className="btn" onClick={() => onNavigate('live')}>
                <Tv size={15} />
                Live TV
              </button>
              <button type="button" className="btn" onClick={onOpenMultiScreen}>
                <Grid size={15} />
                Multi-Screen
              </button>
              <button type="button" className="btn" onClick={onOpenSync}>
                <QrCode size={15} />
                Phone / TV Sync
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="home-hero" style={{ minHeight: 200 }}>
          <div className="home-hero-content">
            <h1 className="home-hero-title">Welcome to Anubis Player</h1>
            <p className="home-hero-sub">
              Your Live TV, Movies, Series, DVR recordings, and multi-device favorites are ready.
            </p>
            <div className="home-hero-actions">
              <button type="button" className="btn btn-primary" onClick={() => onNavigate('live')}>
                <Tv size={16} />
                Browse Live TV
              </button>
              <button type="button" className="btn" onClick={onOpenMultiScreen}>
                <Grid size={15} />
                Multi-Screen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Continue Watching */}
      {continueWatching.length > 0 && (
        <section className="home-shelf">
          <div className="home-shelf-header">
            <h2 className="home-shelf-title">
              <Clock size={17} style={{ color: 'var(--accent)' }} />
              Continue Watching
            </h2>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('history')}>
              View All
            </button>
          </div>
          <div className="home-shelf-row">
            {continueWatching.map((entry) => {
              const pct =
                entry.durationSec && entry.durationSec > 0
                  ? Math.min(100, Math.round(((entry.progressSec || 0) / entry.durationSec) * 100))
                  : 20;
              return (
                <div
                  key={entry.key}
                  className="home-card"
                  onClick={() => onPlayHistory(entry)}
                >
                  <div style={{ position: 'relative', aspectRatio: '16 / 10', background: '#0b1120' }}>
                    {entry.poster ? (
                      <img
                        src={entry.poster}
                        alt=""
                        loading="lazy"
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        onError={(e) => (e.currentTarget.style.display = 'none')}
                      />
                    ) : (
                      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
                        <Play size={26} />
                      </div>
                    )}
                    <div
                      style={{
                        position: 'absolute',
                        bottom: 0,
                        left: 0,
                        right: 0,
                        height: 4,
                        background: 'rgba(255,255,255,0.2)'
                      }}
                    >
                      <div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent)' }} />
                    </div>
                  </div>
                  <div style={{ padding: '9px 10px' }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {entry.title}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                      {formatDuration(entry.progressSec || 0)}
                      {entry.durationSec ? ` / ${formatDuration(entry.durationSec)}` : ''}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Live Sports & Matches On Now */}
      {liveSportsNow.length > 0 && (
        <section className="home-shelf">
          <div className="home-shelf-header">
            <h2 className="home-shelf-title">
              <Radio size={17} style={{ color: '#10b981' }} />
              Live Sports &amp; Matches Radar
            </h2>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('live')}>
              Open Live TV
            </button>
          </div>
          <div className="home-shelf-row">
            {liveSportsNow.map(({ channel, programTitle, isLiveEvent }) => (
              <div
                key={channel.stream_id}
                className="sports-live-card"
                onClick={() => onPlayChannel(channel)}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, color: '#34d399' }}>
                    <span className="sports-live-dot" />
                    {isLiveEvent ? 'MATCH / EVENT ON NOW' : 'SPORTS CHANNEL'}
                  </span>
                  {channel.num && <span className="badge">#{channel.num}</span>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
                  {channel.stream_icon && (
                    <img
                      src={channel.stream_icon}
                      alt=""
                      style={{ width: 34, height: 34, objectFit: 'contain', borderRadius: 6, background: 'rgba(255,255,255,0.06)' }}
                      onError={(e) => (e.currentTarget.style.display = 'none')}
                    />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {channel.name}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {programTitle}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recently Added Movies */}
      {recentMovies.length > 0 && (
        <section className="home-shelf">
          <div className="home-shelf-header">
            <h2 className="home-shelf-title">
              <Film size={17} style={{ color: 'var(--accent)' }} />
              Recently Added Movies
            </h2>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('vod')}>
              All Movies
            </button>
          </div>
          <div className="home-shelf-row">
            {recentMovies.map((vod) => (
              <div key={vod.stream_id} className="home-card" onClick={() => onSelectMovie(vod)}>
                <div style={{ aspectRatio: '2 / 3', background: '#0b1120', position: 'relative' }}>
                  {vod.stream_icon ? (
                    <img
                      src={vod.stream_icon}
                      alt=""
                      loading="lazy"
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      onError={(e) => (e.currentTarget.style.display = 'none')}
                    />
                  ) : (
                    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
                      <Film size={28} />
                    </div>
                  )}
                  {vod.rating && (
                    <span className="badge" style={{ position: 'absolute', top: 6, right: 6, background: 'rgba(8,12,22,0.86)' }}>
                      ★ {vod.rating}
                    </span>
                  )}
                </div>
                <div style={{ padding: '8px 10px', fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {vod.name}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Top Series */}
      {recentSeries.length > 0 && (
        <section className="home-shelf">
          <div className="home-shelf-header">
            <h2 className="home-shelf-title">
              <Flame size={17} style={{ color: '#fb7185' }} />
              Latest &amp; Popular Series
            </h2>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('series')}>
              All Series
            </button>
          </div>
          <div className="home-shelf-row">
            {recentSeries.map((ser) => (
              <div key={ser.series_id} className="home-card" onClick={() => onSelectSeries(ser)}>
                <div style={{ aspectRatio: '2 / 3', background: '#0b1120', position: 'relative' }}>
                  {ser.cover ? (
                    <img
                      src={ser.cover}
                      alt=""
                      loading="lazy"
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      onError={(e) => (e.currentTarget.style.display = 'none')}
                    />
                  ) : (
                    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
                      <Tv size={28} />
                    </div>
                  )}
                  {ser.rating && (
                    <span className="badge" style={{ position: 'absolute', top: 6, right: 6, background: 'rgba(8,12,22,0.86)' }}>
                      ★ {ser.rating}
                    </span>
                  )}
                </div>
                <div style={{ padding: '8px 10px', fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {ser.name}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
