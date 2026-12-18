import React, { useState } from 'react';
import { Eye, EyeOff, FolderOpen, KeyRound, Loader2, Play, Trash2, Tv, X } from 'lucide-react';
import { Playlist, PlaylistsState, formatExpiry } from '../types/iptv';

interface LoginModalProps {
  playlists: Playlist[];
  activePlaylistId: string | null;
  editingPlaylist?: Playlist | null;
  isOverlay?: boolean;
  onClose?: () => void;
  onSuccess: (state: PlaylistsState) => void;
  onSelectExisting: (id: string) => void;
  onDeleteExisting: (id: string) => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({
  playlists,
  activePlaylistId,
  editingPlaylist,
  isOverlay = false,
  onClose,
  onSuccess,
  onSelectExisting,
  onDeleteExisting
}) => {
  const [mode, setMode] = useState<'xtream' | 'm3u' | 'key' | 'syncJson'>(editingPlaylist?.type || 'xtream');
  const [playlistName, setPlaylistName] = useState(editingPlaylist?.name || '');
  const [serverUrl, setServerUrl] = useState(editingPlaylist?.serverUrl || '');
  const [username, setUsername] = useState(editingPlaylist?.username || '');
  const [password, setPassword] = useState(editingPlaylist?.password || '');
  const [showPassword, setShowPassword] = useState(false);

  const [m3uUrl, setM3uUrl] = useState(editingPlaylist?.m3uUrl || '');
  const [localFilePath, setLocalFilePath] = useState(editingPlaylist?.localFilePath || '');
  const [activationKey, setActivationKey] = useState('');
  const [syncJson, setSyncJson] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      let nextState: PlaylistsState;
      if (mode === 'xtream') {
        nextState = await window.iptvAPI.loginXtream({
          id: editingPlaylist?.id,
          name: playlistName,
          serverUrl,
          username,
          password,
          createdAt: editingPlaylist?.createdAt
        });
      } else if (mode === 'm3u') {
        nextState = await window.iptvAPI.addM3uPlaylist({
          id: editingPlaylist?.id,
          name: playlistName,
          m3uUrl: localFilePath ? '' : m3uUrl,
          localFilePath,
          createdAt: editingPlaylist?.createdAt
        });
      } else if (mode === 'key') {
        nextState = await window.iptvAPI.activateKey({
          id: editingPlaylist?.id,
          name: playlistName,
          serverUrl,
          activationKey,
          desiredUsername: username,
          createdAt: editingPlaylist?.createdAt
        });
      } else {
        const parsed = JSON.parse(syncJson.trim());
        const cfgType = String(parsed.type || 'xtream').toLowerCase();
        if (cfgType === 'm3u') {
          nextState = await window.iptvAPI.addM3uPlaylist({
            name: String(parsed.name || playlistName || 'Synced M3U'),
            m3uUrl: String(parsed.m3uUrl || '')
          });
        } else {
          nextState = await window.iptvAPI.loginXtream({
            name: String(parsed.name || playlistName || 'Anubis Player Server'),
            serverUrl: String(parsed.serverUrl || ''),
            username: String(parsed.username || ''),
            password: String(parsed.password || '')
          });
        }
      }
      onSuccess(nextState);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect to IPTV server.');
    } finally {
      setLoading(false);
    }
  };

  const handlePickFile = async () => {
    const file = await window.iptvAPI.pickM3uFile();
    if (file) {
      setLocalFilePath(file);
      setM3uUrl('');
      if (!playlistName.trim()) {
        const base = file.split(/[\\/]/).pop()?.replace(/\.(m3u8?|txt)$/i, '') || 'Local Playlist';
        setPlaylistName(base);
      }
    }
  };

  const body = (
    <div className="login-grid">
      <div className="panel">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <div>
            <h2 style={{ fontSize: 20, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              <KeyRound size={20} color="var(--accent)" />
              {editingPlaylist ? 'Edit IPTV Playlist' : 'Connect IPTV Account'}
            </h2>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
              Sign in with your Xtream Codes credentials or load an M3U playlist.
            </p>
          </div>
          {isOverlay && onClose && (
            <button type="button" className="icon-btn" onClick={onClose} title="Close">
              <X size={16} />
            </button>
          )}
        </div>

        <div className="tab-strip">
          <button
            type="button"
            className={`tab-pill ${mode === 'xtream' ? 'active' : ''}`}
            onClick={() => { setMode('xtream'); setError(''); }}
          >
            Xtream Codes Login
          </button>
          <button
            type="button"
            className={`tab-pill ${mode === 'm3u' ? 'active' : ''}`}
            onClick={() => { setMode('m3u'); setError(''); }}
          >
            M3U URL / File
          </button>
          <button
            type="button"
            className={`tab-pill ${mode === 'key' ? 'active' : ''}`}
            onClick={() => { setMode('key'); setError(''); }}
          >
            Server Key
          </button>
          <button
            type="button"
            className={`tab-pill ${mode === 'syncJson' ? 'active' : ''}`}
            onClick={() => { setMode('syncJson'); setError(''); }}
          >
            Sync JSON
          </button>
        </div>

        {error && <div className="error-banner">{error}</div>}

        <form onSubmit={handleSubmit}>
          {mode !== 'syncJson' && (
            <div className="field">
              <label htmlFor="playlist-name">Playlist Name{mode === 'key' ? ' (optional)' : ''}</label>
              <input
                id="playlist-name"
                type="text"
                placeholder={mode === 'key' ? 'Auto-fill from server name' : 'e.g. Home IPTV'}
                value={playlistName}
                onChange={(e) => setPlaylistName(e.target.value)}
                required={mode !== 'key'}
              />
            </div>
          )}

          {mode === 'key' ? (
            <>
              <div className="field">
                <label htmlFor="key-server-url">Anubis Player Server URL</label>
                <input
                  id="key-server-url"
                  type="text"
                  placeholder="http://localhost:8090 or http://192.168.1.50:8090"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="activation-key">Activation Key</label>
                <input
                  id="activation-key"
                  type="text"
                  placeholder="SV-XXXX-XXXX-XXXX"
                  value={activationKey}
                  onChange={(e) => setActivationKey(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="key-username">Preferred Username (optional)</label>
                <input
                  id="key-username"
                  type="text"
                  placeholder="Leave blank to auto-generate"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>
            </>
          ) : mode === 'syncJson' ? (
            <div className="field">
              <label htmlFor="sync-json">Paste Sync / QR Config JSON</label>
              <textarea
                id="sync-json"
                rows={4}
                placeholder='{"type":"xtream","name":"Anubis Player","serverUrl":"http://...","username":"...","password":"..."}'
                value={syncJson}
                onChange={(e) => setSyncJson(e.target.value)}
                required
              />
            </div>
          ) : mode === 'xtream' ? (
            <>
              <div className="field">
                <label htmlFor="server-url">Server URL</label>
                <input
                  id="server-url"
                  type="text"
                  placeholder="http://example.com:8080"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="xtream-user">Username</label>
                <input
                  id="xtream-user"
                  type="text"
                  placeholder="Your IPTV username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="xtream-pass">Password</label>
                <div className="password-wrap">
                  <input
                    id="xtream-pass"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Your IPTV password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="password-eye"
                    onClick={() => setShowPassword((prev) => !prev)}
                    title={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="field">
                <label htmlFor="m3u-url">M3U / M3U8 URL</label>
                <input
                  id="m3u-url"
                  type="text"
                  placeholder="http://example.com/get.php?username=...&type=m3u_plus"
                  value={m3uUrl}
                  onChange={(e) => {
                    setM3uUrl(e.target.value);
                    if (e.target.value) setLocalFilePath('');
                  }}
                />
              </div>

              <div className="field">
                <label>Or Select Local M3U File</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    type="text"
                    readOnly
                    placeholder="No local file selected"
                    value={localFilePath}
                    style={{ flex: 1 }}
                  />
                  <button type="button" className="btn" onClick={handlePickFile}>
                    <FolderOpen size={15} />
                    Browse
                  </button>
                </div>
              </div>
            </>
          )}

          <button
            type="submit"
            className="btn btn-primary"
            disabled={loading}
            style={{ width: '100%', height: 42, marginTop: 6 }}
          >
            {loading ? (
              <>
                <Loader2 size={16} className="spin" />
                <span>Connecting & Verifying...</span>
              </>
            ) : (
              <>
                <Tv size={16} />
                <span>{editingPlaylist ? 'Save & Reconnect' : 'Login & Load Playlist'}</span>
              </>
            )}
          </button>
        </form>
      </div>

      <div className="panel" style={{ display: 'flex', flexDirection: 'column' }}>
        <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>Saved Playlists</h3>
        <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 14 }}>
          Switch between saved accounts anytime without re-typing credentials.
        </p>

        {playlists.length === 0 ? (
          <div className="empty-state" style={{ padding: '40px 12px', flex: 1 }}>
            <Tv size={32} />
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>No saved playlists yet</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Enter your Playlist Name, Server URL, Username, and Password on the left to start watching and downloading.
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto', maxHeight: 380 }}>
            {playlists.map((pl) => {
              const isActive = pl.id === activePlaylistId;
              const status = pl.accountInfo?.userInfo?.status || 'Active';
              const expiry = formatExpiry(pl.accountInfo?.userInfo?.exp_date);
              return (
                <div
                  key={pl.id}
                  style={{
                    padding: 12,
                    borderRadius: 11,
                    background: isActive ? 'rgba(34, 211, 238, 0.08)' : 'var(--bg-elevated)',
                    border: `1px solid ${isActive ? 'rgba(34, 211, 238, 0.35)' : 'var(--border-subtle)'}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {pl.name}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {pl.type === 'xtream' ? `${pl.username} • ${pl.serverUrl}` : 'M3U Playlist'}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                      Status: <span style={{ color: status === 'Active' ? 'var(--success)' : 'var(--warning)' }}>{status}</span> • Exp: {expiry}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => onSelectExisting(pl.id)}
                      title="Open playlist"
                    >
                      <Play size={13} />
                      Open
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => onDeleteExisting(pl.id)}
                      title="Delete playlist"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  if (isOverlay) {
    return (
      <div className="modal-backdrop">
        <div style={{ width: '100%', maxWidth: 940 }}>{body}</div>
      </div>
    );
  }

  return <div className="login-shell">{body}</div>;
};
