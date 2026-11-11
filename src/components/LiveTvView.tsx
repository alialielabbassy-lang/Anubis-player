import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CalendarClock,
  Clock,
  Columns2,
  Eye,
  EyeOff,
  FolderPlus,
  Heart,
  History,
  LayoutGrid,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Trash2,
  Tv
} from 'lucide-react';
import {
  Category,
  CustomChannelGroup,
  DownloadTask,
  EpgListing,
  LiveStream,
  Playlist,
  buildCatchUpUrlClient,
  buildClientStreamUrl,
  isAdultCategoryName,
  normalizeSearchText
} from '../types/iptv';

interface LiveTvViewProps {
  playlist: Playlist;
  categories: Category[];
  streams: LiveStream[];
  favoriteIds: Set<string>;
  searchQuery: string;
  liveFormat: 'ts' | 'm3u8';
  activeRecordings: DownloadTask[];
  hiddenCategoryIds: Set<string>;
  parentalUnlocked: boolean;
  autoHideAdultCategories: boolean;
  customGroups?: CustomChannelGroup[];
  onSaveCustomGroup?: (group: Partial<CustomChannelGroup>) => void;
  onDeleteCustomGroup?: (groupId: string) => void;
  onToggleHideCategory: (categoryId: string, categoryName: string) => void;
  onPlayChannel: (channel: LiveStream, list: LiveStream[], idx: number) => void;
  onOpenMultiView: (initialChannels: LiveStream[]) => void;
  onPlayCatchUp: (channel: LiveStream, catchUpUrl: string, programTitle: string) => void;
  onScheduleDvr: (
    channel: LiveStream,
    streamUrl: string,
    programTitle: string,
    startAtMs: number,
    endAtMs: number
  ) => void;
  onToggleFavorite: (channel: LiveStream) => void;
  onToggleRecord: (channel: LiveStream, streamUrl: string) => void;
}

function parseEpgTimes(item: EpgListing): { startMs: number; endMs: number; startSec: number; durationMin: number } {
  let startSec = Number(item.start_timestamp || 0);
  let stopSec = Number(item.stop_timestamp || 0);
  if ((!Number.isFinite(startSec) || startSec <= 0) && item.start) {
    const parsed = Date.parse(item.start.replace(' ', 'T'));
    if (Number.isFinite(parsed)) startSec = Math.floor(parsed / 1000);
  }
  if ((!Number.isFinite(stopSec) || stopSec <= 0) && item.end) {
    const parsed = Date.parse(item.end.replace(' ', 'T'));
    if (Number.isFinite(parsed)) stopSec = Math.floor(parsed / 1000);
  }
  const durationMin =
    startSec > 0 && stopSec > startSec ? Math.max(5, Math.round((stopSec - startSec) / 60)) : 60;
  return {
    startMs: startSec > 0 ? startSec * 1000 : 0,
    endMs: stopSec > 0 ? stopSec * 1000 : startSec > 0 ? (startSec + 3600) * 1000 : 0,
    startSec,
    durationMin
  };
}

export const LiveTvView: React.FC<LiveTvViewProps> = ({
  playlist,
  categories,
  streams,
  favoriteIds,
  searchQuery,
  liveFormat,
  activeRecordings,
  hiddenCategoryIds,
  parentalUnlocked,
  autoHideAdultCategories,
  customGroups = [],
  onSaveCustomGroup,
  onDeleteCustomGroup,
  onToggleHideCategory,
  onPlayChannel,
  onOpenMultiView,
  onPlayCatchUp,
  onScheduleDvr,
  onToggleFavorite,
  onToggleRecord
}) => {
  const [selectedCat, setSelectedCat] = useState<string>('ALL');
  const [catFilter, setCatFilter] = useState('');
  const [visibleCount, setVisibleCount] = useState(90);
  const [selectedChannel, setSelectedChannel] = useState<LiveStream | null>(null);
  const [epg, setEpg] = useState<EpgListing[]>([]);
  const [epgLoading, setEpgLoading] = useState(false);

  const [showGroupInput, setShowGroupInput] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [groupMenuChannelId, setGroupMenuChannelId] = useState<string | null>(null);
  const [numZapBuf, setNumZapBuf] = useState('');
  const numZapTimerRef = useRef<number | null>(null);

  const [viewMode, setViewMode] = useState<'grid' | 'guide'>('grid');
  const [xmltvMap, setXmltvMap] = useState<Record<string, EpgListing[]>>({});
  const [xmltvLoading, setXmltvLoading] = useState(false);
  const [healthMap, setHealthMap] = useState<Record<string, 'checking' | 'online' | 'offline'>>({});
  const [healthChecking, setHealthChecking] = useState(false);
  const [quickRecMins, setQuickRecMins] = useState(60);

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
    for (const s of streams) {
      const cid = String(s.category_id || '');
      map.set(cid, (map.get(cid) || 0) + 1);
    }
    return map;
  }, [streams]);

  const filteredCategories = useMemo(() => {
    const q = normalizeSearchText(catFilter);
    return categories.filter((c) => {
      if (restrictedCategoryIds.has(String(c.category_id))) return false;
      if (q && !normalizeSearchText(c.category_name).includes(q)) return false;
      return true;
    });
  }, [categories, catFilter, restrictedCategoryIds]);

  const activeCustomGroup = useMemo(() => {
    if (!selectedCat.startsWith('custom:')) return null;
    const gid = selectedCat.slice(7);
    return customGroups.find((g) => g.id === gid) || null;
  }, [selectedCat, customGroups]);

  const filteredStreams = useMemo(() => {
    const q = normalizeSearchText(searchQuery);
    const customSet = activeCustomGroup ? new Set(activeCustomGroup.channelIds.map(String)) : null;
    return streams.filter((ch) => {
      const cid = String(ch.category_id || '');
      if (restrictedCategoryIds.has(cid)) return false;
      if (!parentalUnlocked && autoHideAdultCategories && isAdultCategoryName(ch.name)) return false;
      if (selectedCat === 'FAV' && !favoriteIds.has(String(ch.stream_id))) return false;
      if (customSet && !customSet.has(String(ch.stream_id))) return false;
      if (!customSet && selectedCat !== 'ALL' && selectedCat !== 'FAV' && cid !== selectedCat) return false;
      if (q && !normalizeSearchText(ch.name).includes(q)) return false;
      return true;
    });
  }, [streams, selectedCat, activeCustomGroup, favoriteIds, searchQuery, restrictedCategoryIds, parentalUnlocked, autoHideAdultCategories]);

  const commitNumZap = useCallback(
    (digits: string) => {
      setNumZapBuf('');
      if (!digits || !streams.length) return;
      const targetNum = parseInt(digits, 10);
      const found =
        streams.find((c) => Number(c.num) === targetNum) ||
        streams[targetNum - 1];
      if (found) {
        const listIdx = filteredStreams.findIndex((c) => String(c.stream_id) === String(found.stream_id));
        onPlayChannel(found, listIdx >= 0 ? filteredStreams : streams, listIdx >= 0 ? listIdx : streams.indexOf(found));
      }
    },
    [streams, filteredStreams, onPlayChannel]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        setNumZapBuf((prev) => {
          const next = (prev + e.key).slice(0, 4);
          if (numZapTimerRef.current) window.clearTimeout(numZapTimerRef.current);
          numZapTimerRef.current = window.setTimeout(() => commitNumZap(next), 1500);
          return next;
        });
      } else if (e.key === 'Enter' && numZapBuf) {
        e.preventDefault();
        if (numZapTimerRef.current) window.clearTimeout(numZapTimerRef.current);
        commitNumZap(numZapBuf);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [numZapBuf, commitNumZap]);

  const handleToggleChannelInGroup = (group: CustomChannelGroup, channelId: string) => {
    if (!onSaveCustomGroup) return;
    const exists = group.channelIds.includes(channelId);
    const nextIds = exists
      ? group.channelIds.filter((id) => id !== channelId)
      : [...group.channelIds, channelId];
    onSaveCustomGroup({ ...group, channelIds: nextIds });
  };

  useEffect(() => {
    setVisibleCount(90);
  }, [selectedCat, searchQuery, playlist.id]);

  useEffect(() => {
    setXmltvMap({});
    setHealthMap({});
  }, [playlist.id]);

  useEffect(() => {
    if (!selectedChannel || playlist.type !== 'xtream') {
      setEpg([]);
      return;
    }
    let cancelled = false;
    setEpgLoading(true);
    window.iptvAPI
      .getSimpleEpg(playlist.id, selectedChannel.stream_id)
      .then((list) => {
        if (!cancelled) setEpg(list || []);
      })
      .catch(() => {
        if (!cancelled) setEpg([]);
      })
      .finally(() => {
        if (!cancelled) setEpgLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedChannel, playlist.id, playlist.type]);

  const loadXmltv = async (forceRefresh = false) => {
    if (playlist.type !== 'xtream' || xmltvLoading) return;
    setXmltvLoading(true);
    try {
      const data = await window.iptvAPI.getXmltvEpg(playlist.id, forceRefresh);
      setXmltvMap(data || {});
    } catch {
      // ignore EPG fetch failure
    } finally {
      setXmltvLoading(false);
    }
  };

  useEffect(() => {
    if (viewMode === 'guide' && playlist.type === 'xtream' && Object.keys(xmltvMap).length === 0) {
      loadXmltv(false);
    }
  }, [viewMode, playlist.type]);

  const runHealthCheck = async () => {
    if (healthChecking) return;
    const targets = filteredStreams.slice(0, 24);
    if (targets.length === 0) return;

    setHealthChecking(true);
    setHealthMap((prev) => {
      const next = { ...prev };
      for (const ch of targets) next[String(ch.stream_id)] = 'checking';
      return next;
    });

    const batchSize = 6;
    for (let i = 0; i < targets.length; i += batchSize) {
      const slice = targets.slice(i, i + batchSize);
      await Promise.all(
        slice.map(async (ch) => {
          const id = String(ch.stream_id);
          const url = buildClientStreamUrl(playlist, 'live', ch, liveFormat);
          try {
            const status = await window.iptvAPI.checkStreamHealth(url);
            setHealthMap((prev) => ({ ...prev, [id]: status }));
          } catch {
            setHealthMap((prev) => ({ ...prev, [id]: 'offline' }));
          }
        })
      );
    }
    setHealthChecking(false);
  };

  const getGuideForChannel = (ch: LiveStream): EpgListing[] => {
    if (ch.epg_channel_id && xmltvMap[ch.epg_channel_id]) {
      return xmltvMap[ch.epg_channel_id];
    }
    const idKey = String(ch.stream_id);
    if (xmltvMap[idKey]) return xmltvMap[idKey];
    const normName = normalizeSearchText(ch.name);
    if (normName && xmltvMap[normName]) return xmltvMap[normName];
    return [];
  };

  const visibleStreams = filteredStreams.slice(0, visibleCount);
  const nowMs = Date.now();

  return (
    <div className="catalog-layout">
      {numZapBuf && <div className="num-zap-osd">CH {numZapBuf}</div>}
      <aside className="category-rail">
        <div className="category-search">
          <input
            type="text"
            placeholder="Filter categories..."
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
            <span className="cat-name">All Channels</span>
            <span className="cat-count">{filteredStreams.length}</span>
          </button>
          <button
            type="button"
            className={`cat-btn ${selectedCat === 'FAV' ? 'active' : ''}`}
            onClick={() => setSelectedCat('FAV')}
          >
            <span className="cat-name">Favorites</span>
            <span className="cat-count">{favoriteIds.size}</span>
          </button>

          {onSaveCustomGroup && (
            <div style={{ margin: '6px 0', borderTop: '1px solid rgba(255,255,255,0.06)', borderBottom: '1px solid rgba(255,255,255,0.06)', padding: '6px 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 8px 4px', fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>
                <span>Custom Groups</span>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 22, height: 22 }}
                  title="New Custom Channel Group"
                  onClick={() => setShowGroupInput((v) => !v)}
                >
                  <Plus size={12} />
                </button>
              </div>
              {showGroupInput && (
                <div style={{ display: 'flex', gap: 4, padding: '2px 6px 6px' }}>
                  <input
                    type="text"
                    className="text-input"
                    placeholder="Group name..."
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newGroupName.trim()) {
                        onSaveCustomGroup({ name: newGroupName.trim(), channelIds: [] });
                        setNewGroupName('');
                        setShowGroupInput(false);
                      }
                    }}
                    style={{ flex: 1, fontSize: 11.5, padding: '4px 7px' }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    style={{ padding: '4px 8px', fontSize: 11 }}
                    onClick={() => {
                      if (!newGroupName.trim()) return;
                      onSaveCustomGroup({ name: newGroupName.trim(), channelIds: [] });
                      setNewGroupName('');
                      setShowGroupInput(false);
                    }}
                  >
                    Add
                  </button>
                </div>
              )}
              {customGroups.map((grp) => (
                <div key={grp.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    className={`cat-btn ${selectedCat === `custom:${grp.id}` ? 'active' : ''}`}
                    style={{ flex: 1, minWidth: 0 }}
                    onClick={() => setSelectedCat(`custom:${grp.id}`)}
                  >
                    <span className="cat-name" style={{ color: '#c4b5fd' }}>★ {grp.name}</span>
                    <span className="cat-count">{grp.channelIds.length}</span>
                  </button>
                  {onDeleteCustomGroup && (
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 24, height: 24, flexShrink: 0 }}
                      title="Delete custom group"
                      onClick={() => {
                        if (selectedCat === `custom:${grp.id}`) setSelectedCat('ALL');
                        onDeleteCustomGroup(grp.id);
                      }}
                    >
                      <Trash2 size={12} color="#fb7185" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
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
                  title={isHidden ? 'Unhide category' : 'Hide category (Parental)'}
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
              <Tv size={20} color="var(--accent)" />
              <span>Live TV</span>
            </div>
            <div className="view-subtitle">
              Showing {visibleStreams.length.toLocaleString()} of {filteredStreams.length.toLocaleString()} channels
            </div>
          </div>

          <div className="view-actions">
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'grid' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode('grid')}
            >
              <LayoutGrid size={14} />
              Channels
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'guide' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode('guide')}
            >
              <CalendarClock size={14} />
              TV Guide
            </button>
            {viewMode === 'guide' && playlist.type === 'xtream' && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => loadXmltv(true)}
                disabled={xmltvLoading}
                title="Refresh Full XMLTV EPG"
              >
                <RefreshCw size={14} />
                {xmltvLoading ? 'Loading EPG...' : 'Refresh EPG'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={runHealthCheck}
              disabled={healthChecking || filteredStreams.length === 0}
              title="Probe top visible channels for online status"
            >
              <Activity size={14} />
              {healthChecking ? 'Checking...' : 'Check Health'}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => onOpenMultiView(filteredStreams.slice(0, 4))}
              disabled={filteredStreams.length === 0}
              title="Watch 2 or 4 live channels side-by-side"
            >
              <Columns2 size={14} />
              Multi-Screen
            </button>
          </div>
        </div>

        <div className="scroll-area">
          {filteredStreams.length === 0 ? (
            <div className="empty-state">
              <Tv size={36} />
              <div style={{ fontWeight: 600 }}>No channels match your filter</div>
            </div>
          ) : viewMode === 'guide' ? (
            <>
              {xmltvLoading && Object.keys(xmltvMap).length === 0 && (
                <div style={{ padding: '12px 4px', color: 'var(--text-secondary)', fontSize: 13 }}>
                  Fetching XMLTV Electronic Program Guide...
                </div>
              )}
              <div className="epg-guide-list">
                {visibleStreams.slice(0, 45).map((ch, idx) => {
                  const programs = getGuideForChannel(ch);
                  const streamUrl = buildClientStreamUrl(playlist, 'live', ch, liveFormat);
                  return (
                    <div key={`${ch.stream_id}-${idx}`} className="epg-channel-row">
                      <div style={{ width: 200, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div className="channel-logo" style={{ width: 38, height: 38 }}>
                          {ch.stream_icon ? (
                            <img
                              src={ch.stream_icon}
                              alt=""
                              loading="lazy"
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).style.display = 'none';
                              }}
                            />
                          ) : (
                            <Tv size={16} />
                          )}
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              fontWeight: 600,
                              fontSize: 13,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              cursor: 'pointer'
                            }}
                            onClick={() => onPlayChannel(ch, filteredStreams, idx)}
                          >
                            {ch.name}
                          </div>
                          <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ padding: '2px 7px', fontSize: 11 }}
                              onClick={() => onPlayChannel(ch, filteredStreams, idx)}
                            >
                              Watch
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ padding: '2px 7px', fontSize: 11 }}
                              onClick={() => setSelectedChannel(ch)}
                            >
                              Full EPG
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="epg-programs-strip">
                        {programs.length === 0 ? (
                          <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '6px 4px' }}>
                            No XMLTV guide entries — click Full EPG or Watch to load channel schedule.
                          </div>
                        ) : (
                          programs.slice(0, 8).map((prog, pIdx) => {
                            const { startMs, endMs, startSec, durationMin } = parseEpgTimes(prog);
                            const isNow = startMs > 0 && endMs > 0 && nowMs >= startMs && nowMs < endMs;
                            const isPast = endMs > 0 && endMs < nowMs;
                            const isFuture = startMs > nowMs;
                            const catchUrl =
                              isPast && startSec > 0 && (ch.tv_archive || prog.has_archive)
                                ? buildCatchUpUrlClient(playlist, ch.stream_id, startSec, durationMin, liveFormat)
                                : '';

                            return (
                              <div key={pIdx} className={`epg-prog-pill ${isNow ? 'now' : ''}`}>
                                <div style={{ fontSize: 11, color: isNow ? 'var(--accent)' : 'var(--text-muted)', fontWeight: 700 }}>
                                  {prog.start ? prog.start.slice(11, 16) : ''}
                                  {prog.end ? ` - ${prog.end.slice(11, 16)}` : ''}
                                  {isNow ? ' • LIVE' : ''}
                                </div>
                                <div
                                  style={{
                                    fontSize: 12.5,
                                    fontWeight: 600,
                                    marginTop: 3,
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis'
                                  }}
                                  title={prog.title}
                                >
                                  {prog.title}
                                </div>
                                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                                  {catchUrl && (
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      style={{ padding: '2px 7px', fontSize: 10.5 }}
                                      onClick={() => onPlayCatchUp(ch, catchUrl, prog.title)}
                                    >
                                      <History size={11} />
                                      Replay
                                    </button>
                                  )}
                                  {isFuture && startMs > 0 && (
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      style={{ padding: '2px 7px', fontSize: 10.5 }}
                                      onClick={() => onScheduleDvr(ch, streamUrl, prog.title, startMs, endMs)}
                                    >
                                      <Clock size={11} />
                                      Schedule DVR
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="channel-grid">
                {visibleStreams.map((ch, idx) => {
                  const idStr = String(ch.stream_id);
                  const isFav = favoriteIds.has(idStr);
                  const streamUrl = buildClientStreamUrl(playlist, 'live', ch, liveFormat);
                  const isRec = activeRecordings.some((r) => r.url === streamUrl && r.status === 'downloading');
                  const health = healthMap[idStr];

                  return (
                    <div
                      key={`${idStr}-${idx}`}
                      className="channel-card"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedChannel(ch);
                        onPlayChannel(ch, filteredStreams, idx);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          setSelectedChannel(ch);
                          onPlayChannel(ch, filteredStreams, idx);
                        }
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setSelectedChannel(ch);
                      }}
                    >
                      <div className="channel-logo">
                        {ch.stream_icon ? (
                          <img
                            src={ch.stream_icon}
                            alt=""
                            loading="lazy"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        ) : (
                          <Tv size={22} />
                        )}
                      </div>

                      <div className="channel-meta">
                        <div className="channel-name" title={ch.name} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {health && (
                            <span
                              className={`health-dot ${health}`}
                              title={`Stream status: ${health}`}
                            />
                          )}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{ch.name}</span>
                        </div>
                        <div className="channel-sub">
                          {ch.num ? `#${ch.num} • ` : ''}
                          {ch.tv_archive ? 'Catch-Up Ready' : 'Live Stream'}
                        </div>
                      </div>

                      <div className="card-icon-actions" onClick={(e) => e.stopPropagation()} style={{ position: 'relative' }}>
                        {customGroups.length > 0 && onSaveCustomGroup && (
                          <>
                            <button
                              type="button"
                              className="icon-btn"
                              title="Add / Remove from Custom Group"
                              onClick={() =>
                                setGroupMenuChannelId((cur) => (cur === idStr ? null : idStr))
                              }
                            >
                              <FolderPlus size={14} />
                            </button>
                            {groupMenuChannelId === idStr && (
                              <div
                                className="quality-menu"
                                style={{ right: 0, bottom: '100%', top: 'auto', minWidth: 165, marginBottom: 4, zIndex: 40 }}
                              >
                                {customGroups.map((g) => {
                                  const inGrp = g.channelIds.includes(idStr);
                                  return (
                                    <button
                                      key={g.id}
                                      type="button"
                                      className={`quality-option ${inGrp ? 'active' : ''}`}
                                      onClick={() => handleToggleChannelInGroup(g, idStr)}
                                    >
                                      <span>{inGrp ? '✓ ' : '+ '} {g.name}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </>
                        )}
                        <button
                          type="button"
                          className="icon-btn"
                          title="Channel EPG, Catch-Up & DVR"
                          onClick={() => setSelectedChannel(ch)}
                        >
                          <CalendarClock size={14} />
                        </button>
                        <button
                          type="button"
                          className={`icon-btn ${isRec ? 'rec-active' : ''}`}
                          title={isRec ? 'Stop recording' : 'Record live channel'}
                          onClick={() => onToggleRecord(ch, streamUrl)}
                        >
                          <Radio size={14} />
                        </button>
                        <button
                          type="button"
                          className={`icon-btn ${isFav ? 'fav-active' : ''}`}
                          title={isFav ? 'Remove favorite' : 'Add to favorites'}
                          onClick={() => onToggleFavorite(ch)}
                        >
                          <Heart size={14} fill={isFav ? 'currentColor' : 'none'} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {visibleCount < filteredStreams.length && (
                <div className="load-more-bar">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setVisibleCount((c) => c + 120)}
                  >
                    Load More ({(filteredStreams.length - visibleCount).toLocaleString()} remaining)
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {selectedChannel && (
          <div className="epg-drawer" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <CalendarClock size={15} color="var(--accent)" />
                  <span>{selectedChannel.name}</span>
                  {selectedChannel.tv_archive ? (
                    <span className="chip" style={{ padding: '2px 7px', fontSize: 10.5 }}>
                      Catch-Up TV Archive
                    </span>
                  ) : null}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                <select
                  className="select-input"
                  style={{ width: 'auto', padding: '4px 8px', fontSize: 11.5 }}
                  value={quickRecMins}
                  onChange={(e) => setQuickRecMins(Number(e.target.value))}
                >
                  <option value={30}>Timer: 30m</option>
                  <option value={60}>Timer: 1h</option>
                  <option value={120}>Timer: 2h</option>
                </select>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const url = buildClientStreamUrl(playlist, 'live', selectedChannel, liveFormat);
                    const startAt = Date.now();
                    onScheduleDvr(
                      selectedChannel,
                      url,
                      `${selectedChannel.name} (${quickRecMins}m Timer)`,
                      startAt,
                      startAt + quickRecMins * 60000
                    );
                  }}
                >
                  <Clock size={13} />
                  Timer Rec
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    const idx = filteredStreams.findIndex(
                      (c) => String(c.stream_id) === String(selectedChannel.stream_id)
                    );
                    onPlayChannel(selectedChannel, filteredStreams, Math.max(0, idx));
                  }}
                >
                  <Play size={13} />
                  Watch Now
                </button>
              </div>
            </div>

            {epgLoading ? (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Loading TV Guide (EPG)...</div>
            ) : epg.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                No EPG schedule reported by provider for this channel. You can still use Timer Rec above.
              </div>
            ) : (
              <div className="epg-programs-strip">
                {epg.slice(0, 12).map((item, idx) => {
                  const { startMs, endMs, startSec, durationMin } = parseEpgTimes(item);
                  const isNow =
                    Number(item.now_playing) === 1 || (startMs > 0 && endMs > 0 && nowMs >= startMs && nowMs < endMs);
                  const isPast = !isNow && endMs > 0 && endMs < nowMs;
                  const canCatchUp =
                    playlist.type === 'xtream' &&
                    startSec > 0 &&
                    (isPast || Number(item.has_archive) === 1 || Number(selectedChannel.tv_archive) === 1);
                  const channelUrl = buildClientStreamUrl(playlist, 'live', selectedChannel, liveFormat);

                  return (
                    <div key={idx} className={`epg-prog-pill ${isNow ? 'now' : ''}`}>
                      <div style={{ fontSize: 11, color: isNow ? 'var(--accent)' : 'var(--text-muted)', fontWeight: 700 }}>
                        {item.start ? item.start.slice(11, 16) : ''}
                        {item.end ? ` - ${item.end.slice(11, 16)}` : ''}
                        {isNow ? ' • NOW' : ''}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          marginTop: 2,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}
                        title={item.title}
                      >
                        {item.title}
                      </div>
                      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                        {canCatchUp && isPast && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: '2px 7px', fontSize: 10.5 }}
                            onClick={() => {
                              const catchUrl = buildCatchUpUrlClient(
                                playlist,
                                selectedChannel.stream_id,
                                startSec,
                                durationMin,
                                liveFormat
                              );
                              if (catchUrl) onPlayCatchUp(selectedChannel, catchUrl, item.title);
                            }}
                          >
                            <History size={11} />
                            Replay
                          </button>
                        )}
                        {endMs > nowMs && startMs > 0 && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: '2px 7px', fontSize: 10.5 }}
                            onClick={() =>
                              onScheduleDvr(selectedChannel, channelUrl, item.title, Math.max(nowMs, startMs), endMs)
                            }
                          >
                            <Clock size={11} />
                            Schedule DVR
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
