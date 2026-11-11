import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Download,
  Film,
  Folder,
  FolderOpen,
  HardDrive,
  Pause,
  Play,
  RotateCw,
  Square,
  Trash2,
  Tv,
  XCircle
} from 'lucide-react';
import { DownloadTask, DvrSchedule, formatBytes, formatDuration } from '../types/iptv';

interface DownloadsViewProps {
  tasks: DownloadTask[];
  dvrSchedules: DvrSchedule[];
  downloadDir: string;
  proxyPort?: number;
  onChangeDownloadDir: () => void;
  onPlayLocalFile: (task: DownloadTask) => void;
  onDeleteDvr: (id: string) => void;
}

function formatDateTimeRange(startAt: number, endAt: number): string {
  const s = new Date(startAt);
  const e = new Date(endAt);
  const datePart = s.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const t1 = s.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const t2 = e.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `${datePart} • ${t1} – ${t2}`;
}

export const DownloadsView: React.FC<DownloadsViewProps> = ({
  tasks,
  dvrSchedules,
  downloadDir,
  proxyPort = 0,
  onChangeDownloadDir,
  onPlayLocalFile,
  onDeleteDvr
}) => {
  const [subTab, setSubTab] = useState<'queue' | 'offline' | 'dvr'>('queue');
  const [offlineFilter, setOfflineFilter] = useState('');
  const [collapsedSeasons, setCollapsedSeasons] = useState<Record<string, boolean>>({});

  const resolvePosterSrc = (task: DownloadTask): string => {
    if (task.localPosterPath && proxyPort > 0) {
      return `http://127.0.0.1:${proxyPort}/local?path=${encodeURIComponent(task.localPosterPath)}`;
    }
    return task.poster || '';
  };

  const queueTasks = useMemo(
    () => tasks.filter((t) => t.status !== 'completed'),
    [tasks]
  );

  const completedTasks = useMemo(() => {
    const q = offlineFilter.trim().toLowerCase();
    return tasks.filter(
      (t) =>
        t.status === 'completed' &&
        (!q ||
          t.title.toLowerCase().includes(q) ||
          (t.seriesName || '').toLowerCase().includes(q) ||
          t.filePath.toLowerCase().includes(q))
    );
  }, [tasks, offlineFilter]);

  const offlineMoviesAndRecs = useMemo(
    () => completedTasks.filter((t) => t.mediaType !== 'series'),
    [completedTasks]
  );

  const offlineSeriesTree = useMemo(() => {
    const groups = new Map<string, { name: string; poster: string; seasons: Map<string, DownloadTask[]> }>();
    for (const task of completedTasks) {
      if (task.mediaType !== 'series') continue;
      const inferredSeries =
        task.seriesName ||
        task.title.split('—')[0].replace(/\bS\d+E\d+\b/gi, '').trim() ||
        'Saved Series';
      const matchSeason = /\bS(\d{1,2})E\d+/i.exec(task.title);
      const seasonKey = String(task.seasonNumber || (matchSeason ? parseInt(matchSeason[1], 10) : '1'));

      if (!groups.has(inferredSeries)) {
        groups.set(inferredSeries, {
          name: inferredSeries,
          poster: resolvePosterSrc(task),
          seasons: new Map()
        });
      }
      const g = groups.get(inferredSeries)!;
      if (!g.poster) g.poster = resolvePosterSrc(task);
      if (!g.seasons.has(seasonKey)) g.seasons.set(seasonKey, []);
      g.seasons.get(seasonKey)!.push(task);
    }
    return Array.from(groups.values()).map((g) => ({
      ...g,
      seasons: Array.from(g.seasons.entries())
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([season, eps]) => ({ season, episodes: eps }))
    }));
  }, [completedTasks, proxyPort]);

  const activeList = subTab === 'queue' ? (queueTasks.length > 0 ? queueTasks : tasks) : completedTasks;

  return (
    <div className="catalog-main">
      <div className="view-header">
        <div>
          <div className="view-title">
            <Download size={20} color="var(--accent)" />
            <span>Downloads, Offline Library & DVR</span>
          </div>
          <div className="view-subtitle" style={{ wordBreak: 'break-all' }}>
            Saving to: <strong>{downloadDir}</strong>
          </div>
        </div>

        <div className="view-actions">
          <button type="button" className="btn btn-sm" onClick={onChangeDownloadDir}>
            <Folder size={14} />
            Change Folder
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => window.iptvAPI.openDownloadFolder()}
          >
            <FolderOpen size={14} />
            Open Folder
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => window.iptvAPI.clearCompletedDownloads()}
          >
            Clear Completed
          </button>
        </div>
      </div>

      <div style={{ padding: '12px 22px 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div className="tabs" style={{ marginBottom: 0 }}>
          <button
            type="button"
            className={`tab-btn ${subTab === 'queue' ? 'active' : ''}`}
            onClick={() => setSubTab('queue')}
          >
            Queue & Active ({queueTasks.length})
          </button>
          <button
            type="button"
            className={`tab-btn ${subTab === 'offline' ? 'active' : ''}`}
            onClick={() => setSubTab('offline')}
          >
            Offline Library ({tasks.filter((t) => t.status === 'completed').length})
          </button>
          <button
            type="button"
            className={`tab-btn ${subTab === 'dvr' ? 'active' : ''}`}
            onClick={() => setSubTab('dvr')}
          >
            Scheduled DVR ({dvrSchedules.length})
          </button>
        </div>

        {subTab === 'offline' && (
          <input
            type="text"
            className="text-input"
            style={{ maxWidth: 260, padding: '6px 10px', fontSize: 12.5 }}
            placeholder="Filter saved offline files..."
            value={offlineFilter}
            onChange={(e) => setOfflineFilter(e.target.value)}
          />
        )}
      </div>

      <div className="scroll-area">
        {subTab === 'dvr' ? (
          dvrSchedules.length === 0 ? (
            <div className="empty-state">
              <CalendarClock size={40} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>No DVR timers scheduled</div>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)', maxWidth: 440 }}>
                Open Live TV or TV Guide and click "Schedule DVR" on upcoming shows or use "Timer Rec" on any channel.
              </div>
            </div>
          ) : (
            <div className="download-list">
              {dvrSchedules.map((sched) => (
                <div key={sched.id} className="download-card">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span>{sched.title}</span>
                        <span
                          className="chip"
                          style={{
                            padding: '2px 8px',
                            fontSize: 11,
                            textTransform: 'capitalize',
                            color:
                              sched.status === 'recording'
                                ? '#fda4af'
                                : sched.status === 'completed'
                                ? '#6ee7b7'
                                : sched.status === 'failed'
                                ? '#fb7185'
                                : 'var(--accent)'
                          }}
                        >
                          {sched.status}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                        {sched.channelName} • {formatDateTimeRange(sched.startAt, sched.endAt)}
                        {sched.error ? ` — ${sched.error}` : ''}
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => onDeleteDvr(sched.id)}
                    >
                      <Trash2 size={13} />
                      {sched.status === 'scheduled' || sched.status === 'recording' ? 'Cancel' : 'Remove'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : activeList.length === 0 ? (
          <div className="empty-state">
            {subTab === 'offline' ? <HardDrive size={40} /> : <Download size={40} />}
            <div style={{ fontSize: 16, fontWeight: 700 }}>
              {subTab === 'offline' ? 'No downloaded offline videos yet' : 'No downloads yet'}
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)', maxWidth: 420 }}>
              Click the Download button on any Movie or Series episode, or click Record on any Live TV channel to save videos to your PC.
            </div>
          </div>
        ) : subTab === 'offline' ? (
          <div className="offline-tree">
            {offlineMoviesAndRecs.length > 0 && (
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 700, marginBottom: 12 }}>
                  <Film size={16} color="var(--accent)" />
                  <span>Movies &amp; Recordings ({offlineMoviesAndRecs.length})</span>
                </div>
                <div className="media-grid">
                  {offlineMoviesAndRecs.map((task) => {
                    const posterSrc = resolvePosterSrc(task);
                    return (
                      <div key={task.id} className="media-card" onClick={() => onPlayLocalFile(task)}>
                        <div className="media-poster">
                          {posterSrc ? (
                            <img src={posterSrc} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = 'none')} />
                          ) : (
                            <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
                              <Play size={28} />
                            </div>
                          )}
                          <span className="badge" style={{ position: 'absolute', bottom: 8, left: 8, background: 'rgba(8,12,22,0.86)' }}>
                            {formatBytes(task.bytesDownloaded)}
                          </span>
                        </div>
                        <div className="media-info">
                          <div className="media-title" title={task.title}>{task.title}</div>
                          <div style={{ display: 'flex', gap: 6, marginTop: 6 }} onClick={(e) => e.stopPropagation()}>
                            <button type="button" className="btn btn-sm btn-primary" style={{ flex: 1 }} onClick={() => onPlayLocalFile(task)}>
                              <Play size={12} />
                              Play
                            </button>
                            <button type="button" className="icon-btn" title="Show in Explorer" onClick={() => window.iptvAPI.showItemInFolder(task.filePath)}>
                              <FolderOpen size={13} />
                            </button>
                            <button type="button" className="icon-btn" title="Delete file" onClick={() => window.iptvAPI.removeDownload(task.id, true)}>
                              <Trash2 size={13} color="#fb7185" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {offlineSeriesTree.map((seriesGroup) => (
              <div key={seriesGroup.name} className="offline-series-group">
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  {seriesGroup.poster ? (
                    <img
                      src={seriesGroup.poster}
                      alt=""
                      style={{ width: 42, height: 60, objectFit: 'cover', borderRadius: 7 }}
                      onError={(e) => (e.currentTarget.style.display = 'none')}
                    />
                  ) : (
                    <div style={{ width: 42, height: 60, borderRadius: 7, background: 'rgba(255,255,255,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Tv size={18} />
                    </div>
                  )}
                  <div>
                    <div style={{ fontSize: 15.5, fontWeight: 800 }}>{seriesGroup.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {seriesGroup.seasons.length} Season(s) •{' '}
                      {seriesGroup.seasons.reduce((acc, s) => acc + s.episodes.length, 0)} Episode(s) Offline
                    </div>
                  </div>
                </div>

                {seriesGroup.seasons.map(({ season, episodes }) => {
                  const key = `${seriesGroup.name}_s${season}`;
                  const collapsed = Boolean(collapsedSeasons[key]);
                  return (
                    <div key={key} className="offline-season-group">
                      <button
                        type="button"
                        className="offline-season-header"
                        onClick={() => setCollapsedSeasons((p) => ({ ...p, [key]: !p[key] }))}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                          Season {season} ({episodes.length} episodes)
                        </span>
                      </button>
                      {!collapsed && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {episodes.map((ep) => (
                            <div
                              key={ep.id}
                              className="download-card"
                              style={{ padding: '10px 14px', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}
                            >
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontWeight: 700, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {ep.title}
                                </div>
                                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                                  {formatBytes(ep.bytesDownloaded)} • Saved offline
                                </div>
                              </div>
                              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                                <button type="button" className="btn btn-sm btn-primary" onClick={() => onPlayLocalFile(ep)}>
                                  <Play size={13} />
                                  Play
                                </button>
                                <button type="button" className="icon-btn" title="Show in Explorer" onClick={() => window.iptvAPI.showItemInFolder(ep.filePath)}>
                                  <FolderOpen size={13} />
                                </button>
                                <button type="button" className="icon-btn" title="Delete file" onClick={() => window.iptvAPI.removeDownload(ep.id, true)}>
                                  <Trash2 size={13} color="#fb7185" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        ) : (
          <div className="download-list">
            {activeList.map((task) => {
              const pct =
                task.totalBytes && task.totalBytes > 0
                  ? Math.min(100, Math.round((task.bytesDownloaded / task.totalBytes) * 100))
                  : task.status === 'completed'
                  ? 100
                  : 0;
              const isRecording = task.mediaType === 'recording' && task.status === 'downloading';

              return (
                <div key={task.id} className="download-card">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {task.title}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2, wordBreak: 'break-all' }}>
                        {task.filePath}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      {isRecording && (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => window.iptvAPI.stopRecording(task.id)}
                        >
                          <Square size={13} />
                          Stop Rec
                        </button>
                      )}

                      {!isRecording && task.status === 'downloading' && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => window.iptvAPI.pauseDownload(task.id)}
                        >
                          <Pause size={13} />
                          Pause
                        </button>
                      )}

                      {(task.status === 'paused' || task.status === 'failed' || task.status === 'cancelled') && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => window.iptvAPI.resumeDownload(task.id)}
                        >
                          {task.status === 'failed' ? <RotateCw size={13} /> : <Play size={13} />}
                          {task.status === 'failed' ? 'Retry' : 'Resume'}
                        </button>
                      )}

                      {(task.status === 'downloading' || task.status === 'queued') && !isRecording && (
                        <button
                          type="button"
                          className="icon-btn"
                          title="Cancel"
                          onClick={() => window.iptvAPI.cancelDownload(task.id)}
                        >
                          <XCircle size={15} />
                        </button>
                      )}

                      {task.status === 'completed' && (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => onPlayLocalFile(task)}
                          >
                            <Play size={13} />
                            Play
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => window.iptvAPI.showItemInFolder(task.filePath)}
                            title="Reveal file in Explorer"
                          >
                            <FolderOpen size={13} />
                            Folder
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            title="Delete local video file"
                            onClick={() => window.iptvAPI.removeDownload(task.id, true)}
                          >
                            <Trash2 size={14} color="#fb7185" />
                          </button>
                        </>
                      )}

                      {task.status !== 'completed' && (
                        <button
                          type="button"
                          className="icon-btn"
                          title="Remove from list"
                          onClick={() => window.iptvAPI.removeDownload(task.id, false)}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="progress-track">
                      <div
                        className={`progress-fill ${task.status}`}
                        style={{ width: `${task.mediaType === 'recording' && task.status === 'downloading' ? 100 : pct}%` }}
                      />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>
                      <span>
                        <strong style={{ textTransform: 'capitalize', color: task.status === 'failed' ? '#fb7185' : 'var(--text-primary)' }}>
                          {isRecording ? 'Recording Live' : task.status}
                        </strong>
                        {task.error ? ` — ${task.error}` : ''}
                      </span>
                      <span>
                        {formatBytes(task.bytesDownloaded)}
                        {task.totalBytes ? ` / ${formatBytes(task.totalBytes)} (${pct}%)` : ''}
                        {task.status === 'downloading' && task.speedBytesPerSec > 0
                          ? ` • ${formatBytes(task.speedBytesPerSec)}/s`
                          : ''}
                        {task.status === 'downloading' && task.etaSeconds
                          ? ` • ETA ${formatDuration(task.etaSeconds)}`
                          : ''}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
