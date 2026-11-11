import React from 'react';
import { CheckCircle2, Edit3, PlusCircle, RefreshCw, Trash2, Users } from 'lucide-react';
import { Playlist, formatExpiry } from '../types/iptv';

interface PlaylistsViewProps {
  playlists: Playlist[];
  activePlaylistId: string | null;
  onAddNew: () => void;
  onEdit: (playlist: Playlist) => void;
  onSelect: (id: string) => void;
  onRefresh: (id: string) => void;
  onDelete: (id: string) => void;
}

export const PlaylistsView: React.FC<PlaylistsViewProps> = ({
  playlists,
  activePlaylistId,
  onAddNew,
  onEdit,
  onSelect,
  onRefresh,
  onDelete
}) => {
  return (
    <div className="catalog-main">
      <div className="view-header">
        <div>
          <div className="view-title">
            <Users size={20} color="var(--accent)" />
            <span>Saved Playlists & Accounts</span>
          </div>
          <div className="view-subtitle">Manage your Xtream Codes accounts and M3U playlists</div>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={onAddNew}>
          <PlusCircle size={15} />
          Add Playlist
        </button>
      </div>

      <div className="scroll-area">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 14 }}>
          {playlists.map((pl) => {
            const isActive = pl.id === activePlaylistId;
            const u = pl.accountInfo?.userInfo;
            return (
              <div
                key={pl.id}
                className="download-card"
                style={{
                  borderColor: isActive ? 'rgba(34, 211, 238, 0.45)' : 'var(--border-subtle)',
                  background: isActive ? 'rgba(34, 211, 238, 0.06)' : 'var(--bg-card)'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong style={{ fontSize: 16 }}>{pl.name}</strong>
                      {isActive && (
                        <span className="chip" style={{ color: 'var(--accent)', background: 'rgba(34,211,238,0.14)' }}>
                          Active
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4, wordBreak: 'break-all' }}>
                      {pl.type === 'xtream' ? pl.serverUrl : pl.m3uUrl || pl.localFilePath}
                    </div>
                  </div>
                </div>

                {pl.type === 'xtream' && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: 8,
                      fontSize: 12,
                      color: 'var(--text-secondary)',
                      background: 'rgba(0,0,0,0.2)',
                      padding: 10,
                      borderRadius: 8
                    }}
                  >
                    <div>Username: <strong style={{ color: 'var(--text-primary)' }}>{pl.username}</strong></div>
                    <div>
                      Status:{' '}
                      <strong style={{ color: u?.status === 'Active' ? 'var(--success)' : 'var(--warning)' }}>
                        {u?.status || 'Unknown'}
                      </strong>
                    </div>
                    <div>Expires: <strong style={{ color: 'var(--text-primary)' }}>{formatExpiry(u?.exp_date)}</strong></div>
                    <div>
                      Connections:{' '}
                      <strong style={{ color: 'var(--text-primary)' }}>
                        {u?.active_cons ?? '0'} / {u?.max_connections ?? '1'}
                      </strong>
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {!isActive && (
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => onSelect(pl.id)}>
                      <CheckCircle2 size={14} />
                      Switch To
                    </button>
                  )}
                  <button type="button" className="btn btn-sm" onClick={() => onRefresh(pl.id)}>
                    <RefreshCw size={14} />
                    Refresh
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => onEdit(pl)}>
                    <Edit3 size={14} />
                    Edit
                  </button>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => onDelete(pl.id)}>
                    <Trash2 size={14} />
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
