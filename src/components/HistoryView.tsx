import React from 'react';
import { Clock, Play, Trash2, Tv, X } from 'lucide-react';
import { HistoryEntry, formatDuration } from '../types/iptv';

interface HistoryViewProps {
  history: HistoryEntry[];
  onResume: (entry: HistoryEntry) => void;
  onRemoveItem: (key: string) => void;
  onClearHistory: () => void;
}

function formatTimeAgo(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  history,
  onResume,
  onRemoveItem,
  onClearHistory
}) => {
  const latest = history[0] || null;
  const rest = history.slice(1);

  return (
    <div className="catalog-main">
      <div className="view-header">
        <div>
          <div className="view-title">
            <Clock size={20} color="var(--accent)" />
            <span>Recently Watched</span>
          </div>
          <div className="view-subtitle">{history.length} recent items</div>
        </div>
        {history.length > 0 && (
          <button type="button" className="btn btn-sm btn-danger" onClick={onClearHistory}>
            <Trash2 size={14} />
            Clear All
          </button>
        )}
      </div>

      <div className="scroll-area">
        {history.length === 0 ? (
          <div className="empty-state">
            <Clock size={36} />
            <div style={{ fontWeight: 600 }}>No recently watched items yet</div>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Channels, movies, and episodes you watch will appear here so you can resume quickly.
            </div>
          </div>
        ) : (
          <>
            {latest && (
              <div className="recent-hero">
                <div style={{ display: 'flex', alignItems: 'center', gap: 16, minWidth: 0, flex: 1 }}>
                  <div className="channel-logo" style={{ width: 68, height: 68 }}>
                    {latest.poster ? <img src={latest.poster} alt="" style={{ objectFit: 'cover', padding: 0 }} /> : <Tv size={26} />}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--accent)' }}>
                      Last Recently Watched • {formatTimeAgo(latest.updatedAt)}
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 700, marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {latest.title}
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                      {latest.subtitle || latest.mediaType.toUpperCase()}
                      {latest.progressSec && latest.progressSec > 5
                        ? ` • Watched ${formatDuration(latest.progressSec)}${
                            latest.durationSec ? ` / ${formatDuration(latest.durationSec)}` : ''
                          }`
                        : ''}
                    </div>
                    {latest.durationSec && latest.durationSec > 0 && latest.progressSec ? (
                      <div className="progress-track" style={{ marginTop: 8, maxWidth: 340, height: 5 }}>
                        <div
                          className="progress-fill"
                          style={{
                            width: `${Math.min(100, Math.round((latest.progressSec / latest.durationSec) * 100))}%`
                          }}
                        />
                      </div>
                    ) : null}
                  </div>
                </div>

                <button type="button" className="btn btn-primary" onClick={() => onResume(latest)}>
                  <Play size={16} />
                  {latest.progressSec && latest.progressSec > 10 ? 'Resume Watching' : 'Watch Again'}
                </button>
              </div>
            )}

            {rest.length > 0 && (
              <div className="channel-grid">
                {rest.map((item) => {
                  const pct =
                    item.durationSec && item.durationSec > 0 && item.progressSec
                      ? Math.min(100, Math.round((item.progressSec / item.durationSec) * 100))
                      : 0;
                  return (
                    <div key={item.key} className="channel-card" onClick={() => onResume(item)}>
                      <div className="channel-logo">
                        {item.poster ? <img src={item.poster} alt="" /> : <Tv size={22} />}
                      </div>
                      <div className="channel-meta">
                        <div className="channel-name" title={item.title}>{item.title}</div>
                        <div className="channel-sub">
                          {item.mediaType.toUpperCase()} • {formatTimeAgo(item.updatedAt)}
                        </div>
                        {item.progressSec && item.progressSec > 5 ? (
                          <div style={{ fontSize: 11, color: 'var(--accent)', marginTop: 2 }}>
                            Resume at {formatDuration(item.progressSec)}
                            {item.durationSec ? ` / ${formatDuration(item.durationSec)}` : ''}
                          </div>
                        ) : null}
                        {pct > 0 && (
                          <div className="progress-track" style={{ marginTop: 5, height: 4 }}>
                            <div className="progress-fill" style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </div>
                      <div className="card-icon-actions" onClick={(e) => e.stopPropagation()}>
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => onResume(item)}>
                          <Play size={13} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          title="Remove from Recently Watched"
                          onClick={() => onRemoveItem(item.key)}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
