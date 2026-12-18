import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Cloud,
  Copy,
  Download,
  FolderSync,
  KeyRound,
  QrCode,
  RefreshCw,
  Shield,
  Smartphone,
  Tv,
  Upload,
  X
} from 'lucide-react';
import { AppSettings, CompanionStatus, Playlist } from '../types/iptv';

interface SyncModalProps {
  playlist: Playlist;
  syncFolder: string;
  onClose: () => void;
  onSyncApplied: () => void;
  onSyncFolderUpdated: (nextFolder: string) => void;
  onSettingsUpdated?: (settings: AppSettings) => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const SyncModal: React.FC<SyncModalProps> = ({
  playlist,
  syncFolder,
  onClose,
  onSyncApplied,
  onSyncFolderUpdated,
  onSettingsUpdated,
  onNotify
}) => {
  const playlistId = playlist.id;
  const [setupQr, setSetupQr] = useState('');
  const playlistConfig = playlist.type === 'xtream' && playlist.serverUrl && playlist.username && playlist.password
    ? { type: 'xtream', name: playlist.name, serverUrl: playlist.serverUrl, username: playlist.username, password: playlist.password }
    : playlist.type === 'm3u' && playlist.m3uUrl && (playlist.m3uUrl.startsWith('https://') || playlist.m3uUrl.startsWith('http://'))
      ? { type: 'm3u', name: playlist.name, m3uUrl: playlist.m3uUrl }
      : null;
  const setupJson = playlistConfig ? JSON.stringify(playlistConfig) : '';
  const [status, setStatus] = useState<CompanionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState('');
  const [selectedUrlIdx, setSelectedUrlIdx] = useState(0);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const [cloudToken, setCloudToken] = useState('');
  const [cloudGistId, setCloudGistId] = useState('');
  const [cloudAuto, setCloudAuto] = useState(false);
  const [cloudLastAt, setCloudLastAt] = useState<number>(0);
  const [cloudBusy, setCloudBusy] = useState(false);

  const loadStatus = async () => {
    const s = await window.iptvAPI.getCompanionStatus();
    setStatus(s);
  };

  useEffect(() => {
    loadStatus().catch(() => {});
    window.iptvAPI
      .getSettings()
      .then((cfg) => {
        setCloudToken(cfg.cloudSyncToken || '');
        setCloudGistId(cfg.cloudSyncGistId || '');
        setCloudAuto(Boolean(cfg.cloudSyncAuto));
        setCloudLastAt(cfg.lastCloudSyncAt || cfg.cloudSyncLastAt || 0);
      })
      .catch(() => {});
  }, []);

  const primaryUrl =
    status && status.urls.length > 0
      ? status.urls[Math.min(selectedUrlIdx, status.urls.length - 1)]
      : '';
  const qrTargetUrl =
    primaryUrl && status?.requirePin && status.pin
      ? `${primaryUrl}/?pin=${encodeURIComponent(status.pin)}`
      : primaryUrl;

  useEffect(() => {
    let cancelled = false;
    if (!status?.enabled || !qrTargetUrl) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(qrTargetUrl, { width: 170, margin: 1 })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [status?.enabled, qrTargetUrl]);

  const handleCopy = (val: string) => {
    navigator.clipboard.writeText(val).catch(() => {});
    setCopiedUrl(val);
    onNotify('Copied link to clipboard', 'success');
    window.setTimeout(() => setCopiedUrl(''), 1800);
  };

  const handleToggleEnabled = async (enabled: boolean) => {
    setBusy(true);
    try {
      const next = await window.iptvAPI.setCompanionEnabled(enabled);
      setStatus(next);
      onNotify(enabled ? 'Phone & TV Sync Server started' : 'Phone & TV Sync Server stopped', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to toggle sync server', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePin = async () => {
    if (!status) return;
    const next = await window.iptvAPI.updateCompanionConfig({ requirePin: !status.requirePin });
    setStatus(next);
  };

  const handleNewPin = async () => {
    const next = await window.iptvAPI.updateCompanionConfig({ regeneratePin: true });
    setStatus(next);
    onNotify(`Generated new PIN: ${next.pin}`, 'success');
  };

  const handleCloudSync = async () => {
    if (!cloudToken.trim()) {
      onNotify('Enter your GitHub Personal Access Token (gist scope) first.', 'error');
      return;
    }
    setCloudBusy(true);
    try {
      const saved = await window.iptvAPI.saveSettings({
        cloudSyncToken: cloudToken.trim(),
        cloudSyncGistId: cloudGistId.trim(),
        cloudSyncAuto: cloudAuto
      });
      if (onSettingsUpdated) onSettingsUpdated(saved);

      const res = await window.iptvAPI.syncNowWithCloud(playlistId);
      setCloudGistId(res.gistId);
      setCloudLastAt(res.updatedAt);
      const refreshedSettings = await window.iptvAPI.getSettings();
      if (onSettingsUpdated) onSettingsUpdated(refreshedSettings);
      onSyncApplied();
      onNotify('Cloud Gist Sync complete! Favorites & Recently Watched merged.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Cloud sync failed', 'error');
    } finally {
      setCloudBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-card-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Smartphone size={18} color="var(--accent)" />
            <span style={{ fontWeight: 700, fontSize: 16 }}>Phone, Smart TV & Cloud Sync</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {setupJson && (
            <section className="panel">
              <h3>Transfer this playlist to Anubis Player</h3>
              <p>On your phone, open Playlists → Add → Sync JSON. Paste this setup or import a picture of its QR code.</p>
              <p>The setup contains your playlist login. Share it only with your own devices.</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm" onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(setupJson);
                    onNotify('Playlist setup copied', 'success');
                  } catch {
                    onNotify('Could not copy playlist setup', 'error');
                  }
                }}>
                  <Copy size={14} /> Copy Playlist Setup
                </button>
                <button type="button" className="btn btn-sm" onClick={async () => {
                  if (setupQr) {
                    setSetupQr('');
                    return;
                  }
                  try {
                    setSetupQr(await QRCode.toDataURL(setupJson, { width: 320, margin: 3 }));
                  } catch {
                    onNotify('Could not make a QR code. Use Copy Playlist Setup.', 'error');
                  }
                }}>
                  <QrCode size={14} /> {setupQr ? 'Hide Playlist QR' : 'Show Playlist QR'}
                </button>
              </div>
              {setupQr && (
                <div style={{ marginTop: 12 }}>
                  <img width={220} height={220} src={setupQr} alt="Playlist setup QR code" />
                  <div><a className="btn btn-sm" href={setupQr} download="anubis-player-playlist-setup.png">Save QR image</a></div>
                </div>
              )}
            </section>
          )}

          {/* 1. Local Companion Server + QR Code */}
          <div className="panel" style={{ marginBottom: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div>
                <h3 style={{ marginBottom: 4 }}>1. Phone & Smart TV Web Companion (Same Wi-Fi)</h3>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  Open this QR in a browser on the same Wi-Fi for Favorites and PC Remote Control. To add a playlist in the native app, use Transfer this playlist above.
                </div>
              </div>
              <button
                type="button"
                className={`btn ${status?.enabled ? 'btn-danger' : 'btn-primary'}`}
                disabled={busy || !status}
                onClick={() => handleToggleEnabled(!status?.enabled)}
              >
                {status?.enabled ? 'Stop Server' : 'Start Sync Server'}
              </button>
            </div>

            {status?.enabled && (
              <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-sm" onClick={handleTogglePin}>
                    <Shield size={14} />
                    {status.requirePin ? `PIN Required: ${status.pin}` : 'PIN Disabled'}
                  </button>
                  {status.requirePin && (
                    <button type="button" className="btn btn-sm" onClick={handleNewPin}>
                      <KeyRound size={14} />
                      New PIN
                    </button>
                  )}
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Favorites and Recently Watched sync in real time • Includes PC Remote Control
                  </span>
                </div>

                {status.urls.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                    {qrDataUrl && (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                        <div className="qr-box">
                          <img src={qrDataUrl} alt="Companion QR Code" width={150} height={150} />
                        </div>
                        <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                          <QrCode size={12} /> Scan to open & auto-login
                        </span>
                      </div>
                    )}

                    <div style={{ flex: 1, minWidth: 260, display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {status.urls.map((u, idx) => (
                        <div
                          key={u}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            padding: '8px 12px',
                            background: selectedUrlIdx === idx ? 'rgba(34,211,238,0.1)' : 'rgba(255,255,255,0.04)',
                            border: `1px solid ${selectedUrlIdx === idx ? 'var(--accent)' : 'var(--border-subtle)'}`,
                            borderRadius: 9,
                            cursor: 'pointer'
                          }}
                          onClick={() => setSelectedUrlIdx(idx)}
                        >
                          <code style={{ color: 'var(--accent)', fontSize: 13 }}>{u}</code>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCopy(u);
                            }}
                          >
                            {copiedUrl === u ? <Check size={13} /> : <Copy size={13} />}
                            Copy
                          </button>
                        </div>
                      ))}

                      {status.m3uUrls.length > 0 && (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            padding: '7px 12px',
                            background: 'rgba(255,255,255,0.03)',
                            border: '1px dashed var(--border-subtle)',
                            borderRadius: 9
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Live M3U Favorites URL (TiviMate / Kodi / VLC):</div>
                            <code style={{ color: '#c4b5fd', fontSize: 11.5, wordBreak: 'break-all' }}>{status.m3uUrls[0]}</code>
                          </div>
                          <button type="button" className="btn btn-sm" onClick={() => handleCopy(status.m3uUrls[0])}>
                            {copiedUrl === status.m3uUrls[0] ? <Check size={13} /> : <Copy size={13} />}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2. Export Favorites for Smart TV Players */}
          <div className="panel" style={{ marginBottom: 0 }}>
            <h3 style={{ marginBottom: 4 }}>2. Export Favorites M3U for Smart TV Apps</h3>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
              Export a clean `.m3u` file containing your Favorite channels, movies, and series episodes for VLC, Kodi, TiviMate, or Smart TV USB import.
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                const res = await window.iptvAPI.exportFavoritesM3u(playlistId);
                if (res) {
                  onNotify(`Exported ${res.count} favorite items to ${res.filePath}`, 'success');
                }
              }}
            >
              <Tv size={14} />
              Export Favorites M3U
            </button>
          </div>

          {/* 3. Shared Folder & JSON Sync */}
          <div className="panel" style={{ marginBottom: 0 }}>
            <h3 style={{ marginBottom: 4 }}>3. Cross-Device Folder Sync (OneDrive / Google Drive / NAS)</h3>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
              Point all your PCs to a shared cloud-synced folder (OneDrive, Dropbox, Google Drive) to automatically merge Favorites and Recently Watched.
            </div>

            {syncFolder && (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10, wordBreak: 'break-all' }}>
                Linked Sync Folder: <strong style={{ color: 'var(--text-primary)' }}>{syncFolder}</strong>
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const updated = await window.iptvAPI.pickSyncFolder(playlistId);
                  if (updated) {
                    onSyncFolderUpdated(updated.syncFolder || '');
                    onSyncApplied();
                    onNotify('Linked shared sync folder and merged favorites!', 'success');
                  }
                }}
              >
                <FolderSync size={14} />
                {syncFolder ? 'Change Sync Folder' : 'Choose Sync Folder'}
              </button>
              {syncFolder && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={async () => {
                    await window.iptvAPI.syncNowWithFolder(playlistId);
                    onSyncApplied();
                    onNotify('Synced with shared folder', 'success');
                  }}
                >
                  <RefreshCw size={14} />
                  Sync Now
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const res = await window.iptvAPI.exportSyncFile(playlistId);
                  if (res) onNotify(`Saved sync file to ${res.filePath}`, 'success');
                }}
              >
                <Download size={14} />
                Export Sync JSON
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const res = await window.iptvAPI.importSyncFile(playlistId);
                  if (res) {
                    onSyncApplied();
                    onNotify('Favorites & Recently Watched imported!', 'success');
                  }
                }}
              >
                <Upload size={14} />
                Import Sync JSON
              </button>
            </div>
          </div>

          {/* 4. Private GitHub Gist Cloud Account Sync */}
          <div className="panel" style={{ marginBottom: 0 }}>
            <h3 style={{ marginBottom: 4, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Cloud size={16} color="var(--accent)" />
              4. Cloud Sync Across Devices Even When PC Is Off (Private GitHub Gist)
            </h3>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
              Use a personal GitHub Token (`gist` scope) to store encrypted/private backup state in your own GitHub Gist so multiple PCs stay synced independently.
            </div>

            <div className="form-grid" style={{ gap: 10 }}>
              <div className="form-field">
                <label className="form-label">GitHub Personal Access Token (`gist` scope)</label>
                <input
                  type="password"
                  className="text-input"
                  placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                  value={cloudToken}
                  onChange={(e) => setCloudToken(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label className="form-label">Gist ID (leave blank on first PC; paste this ID on other PCs)</label>
                <input
                  type="text"
                  className="text-input"
                  placeholder="Auto-created on first sync"
                  value={cloudGistId}
                  onChange={(e) => setCloudGistId(e.target.value)}
                />
              </div>
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginTop: 10,
                fontSize: 12.5,
                color: 'var(--text-secondary)',
                cursor: 'pointer'
              }}
            >
              <input
                type="checkbox"
                checked={cloudAuto}
                onChange={async (e) => {
                  const next = e.target.checked;
                  setCloudAuto(next);
                  const saved = await window.iptvAPI.saveSettings({ cloudSyncAuto: next });
                  if (onSettingsUpdated) onSettingsUpdated(saved);
                  onNotify(next ? 'Auto Cloud Sync enabled' : 'Auto Cloud Sync disabled', 'info');
                }}
              />
              <span>Auto-sync changes to GitHub Gist silently in the background</span>
            </label>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                {cloudLastAt
                  ? `Last synced: ${new Date(cloudLastAt).toLocaleString()}`
                  : 'Not synced to GitHub Gist yet'}
              </span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={cloudBusy}
                onClick={handleCloudSync}
              >
                <Cloud size={14} />
                {cloudBusy ? 'Syncing Cloud...' : 'Save & Sync Cloud Now'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
