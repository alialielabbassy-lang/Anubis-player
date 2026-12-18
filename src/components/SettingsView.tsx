import React, { useEffect, useState } from 'react';
import { Folder, KeyRound, Lock, Settings, ShieldAlert, Sparkles, Trash2, Unlock, UserPlus, Users, Wrench } from 'lucide-react';
import { AppSettings, EngineMode, ToolStatus, UserProfile, VideoQuality } from '../types/iptv';

interface SettingsViewProps {
  settings: AppSettings;
  parentalUnlocked?: boolean;
  categoryNames?: Map<string, string>;
  onRequestParentalUnlock?: () => void;
  onSaveSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onSettingsUpdated?: (next: AppSettings) => void;
  onSwitchProfile?: (profileId: string) => Promise<void>;
  onPickDownloadDir: () => Promise<void>;
  onPickFfmpegFile: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  parentalUnlocked = true,
  categoryNames,
  onRequestParentalUnlock,
  onSaveSettings,
  onSettingsUpdated,
  onSwitchProfile,
  onPickDownloadDir,
  onPickFfmpegFile
}) => {
  const [maxDl, setMaxDl] = useState(settings.maxConcurrentDownloads);
  const [userAgent, setUserAgent] = useState(settings.userAgent);
  const [liveFormat, setLiveFormat] = useState<'ts' | 'm3u8'>(settings.liveStreamFormat);
  const [engine, setEngine] = useState<EngineMode>(settings.playerEngine);
  const [defaultQuality, setDefaultQuality] = useState<VideoQuality>(settings.defaultQuality || 'original');
  const [tmdbKey, setTmdbKey] = useState(settings.tmdbApiKey || '');
  const [openSubKey, setOpenSubKey] = useState(settings.openSubtitlesApiKey || '');

  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileAvatar, setNewProfileAvatar] = useState('🎬');
  const [newProfileColor, setNewProfileColor] = useState('#818cf8');
  const [newProfileKids, setNewProfileKids] = useState(false);

  const [parentalEnabled, setParentalEnabled] = useState(Boolean(settings.parentalEnabled));
  const [parentalPin, setParentalPin] = useState(settings.parentalPin || '0000');
  const [autoHideAdult, setAutoHideAdult] = useState(
    settings.autoHideAdultCategories !== undefined ? Boolean(settings.autoHideAdultCategories) : true
  );

  const [tools, setTools] = useState<ToolStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);

  const handleRunAutoUpdate = async () => {
    if (updatingApp) return;
    setUpdatingApp(true);
    try {
      const res = await window.iptvAPI.applyUpdate();
      alert(res?.message || 'Anubis Player updated and refreshed successfully!');
    } catch (err: any) {
      alert(`Auto-update: ${err?.message || err}`);
    } finally {
      setUpdatingApp(false);
    }
  };

  useEffect(() => {
    setMaxDl(settings.maxConcurrentDownloads);
    setUserAgent(settings.userAgent);
    setLiveFormat(settings.liveStreamFormat);
    setEngine(settings.playerEngine);
    setDefaultQuality(settings.defaultQuality || 'original');
    setTmdbKey(settings.tmdbApiKey || '');
    setOpenSubKey(settings.openSubtitlesApiKey || '');
    setParentalEnabled(Boolean(settings.parentalEnabled));
    setParentalPin(settings.parentalPin || '0000');
    setAutoHideAdult(settings.autoHideAdultCategories !== undefined ? Boolean(settings.autoHideAdultCategories) : true);
  }, [settings]);

  const handleCreateProfile = async () => {
    const clean = newProfileName.trim();
    if (!clean) return;
    const next = await window.iptvAPI.upsertProfile({
      name: clean,
      avatar: newProfileAvatar,
      color: newProfileColor,
      isKids: newProfileKids
    });
    setNewProfileName('');
    setNewProfileKids(false);
    onSettingsUpdated?.(next);
    if (onSwitchProfile && next.activeProfileId) {
      await onSwitchProfile(next.activeProfileId);
    }
  };

  const handleDeleteProfile = async (id: string) => {
    const next = await window.iptvAPI.deleteProfile(id);
    onSettingsUpdated?.(next);
    if (onSwitchProfile && next.activeProfileId && next.activeProfileId !== settings.activeProfileId) {
      await onSwitchProfile(next.activeProfileId);
    }
  };

  useEffect(() => {
    window.iptvAPI.getToolStatus().then(setTools).catch(() => {});
  }, [settings.ffmpegPath]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveSettings({
        maxConcurrentDownloads: maxDl,
        userAgent,
        liveStreamFormat: liveFormat,
        playerEngine: engine,
        defaultQuality
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveParental = async () => {
    if (settings.parentalEnabled && !parentalUnlocked) {
      if (onRequestParentalUnlock) onRequestParentalUnlock();
      return;
    }
    const cleanPin = /^\d{4,6}$/.test(parentalPin.trim()) ? parentalPin.trim() : '0000';
    setSaving(true);
    try {
      await onSaveSettings({
        parentalEnabled,
        parentalPin: cleanPin,
        autoHideAdultCategories: autoHideAdult
      });
    } finally {
      setSaving(false);
    }
  };

  const hiddenMap = settings.hiddenCategoryIds || { live: [], vod: [], series: [] };
  const hiddenEntries: Array<{ section: 'live' | 'vod' | 'series'; id: string }> = [
    ...(hiddenMap.live || []).map((id) => ({ section: 'live' as const, id: String(id) })),
    ...(hiddenMap.vod || []).map((id) => ({ section: 'vod' as const, id: String(id) })),
    ...(hiddenMap.series || []).map((id) => ({ section: 'series' as const, id: String(id) }))
  ];

  const handleUnhide = async (section: 'live' | 'vod' | 'series', id: string) => {
    if (settings.parentalEnabled && !parentalUnlocked) {
      if (onRequestParentalUnlock) onRequestParentalUnlock();
      return;
    }
    const next = {
      live: [...(hiddenMap.live || [])],
      vod: [...(hiddenMap.vod || [])],
      series: [...(hiddenMap.series || [])]
    };
    next[section] = next[section].filter((item) => String(item) !== id);
    await onSaveSettings({ hiddenCategoryIds: next });
  };

  const parentalLocked = Boolean(settings.parentalEnabled) && !parentalUnlocked;

  return (
    <div className="catalog-main">
      <div className="view-header">
        <div>
          <div className="view-title">
            <Settings size={20} color="var(--accent)" />
            <span>Settings</span>
          </div>
          <div className="view-subtitle">Download folder, player compatibility engines, and parental controls</div>
        </div>
      </div>

      <div className="scroll-area" style={{ maxWidth: 820 }}>
        <div className="panel">
          <h3>Downloads & Storage</h3>
          <div className="form-grid" style={{ gap: 16 }}>
            <div className="form-field">
              <label className="form-label">Download Folder</label>
              <div className="input-row">
                <input type="text" className="text-input" value={settings.downloadDir} readOnly />
                <button type="button" className="btn" onClick={onPickDownloadDir}>
                  <Folder size={15} />
                  Browse...
                </button>
              </div>
            </div>

            <div className="form-field" style={{ maxWidth: 260 }}>
              <label className="form-label">Max Simultaneous Downloads</label>
              <select
                className="select-input"
                value={maxDl}
                onChange={(e) => setMaxDl(Number(e.target.value))}
              >
                <option value={1}>1 download at a time</option>
                <option value={2}>2 concurrent downloads</option>
                <option value={3}>3 concurrent downloads</option>
                <option value={4}>4 concurrent downloads</option>
              </select>
            </div>
          </div>
        </div>

        <div className="panel">
          <h3>Playback & Stream Compatibility</h3>
          <div className="form-grid" style={{ gap: 16 }}>
            <div className="form-grid form-grid-2">
              <div className="form-field">
                <label className="form-label">Default Player Engine</label>
                <select
                  className="select-input"
                  value={engine}
                  onChange={(e) => setEngine(e.target.value as EngineMode)}
                >
                  <option value="auto">Auto (Direct + Smart Fallback)</option>
                  <option value="remux">FFmpeg Remux (Great for MKV / TS)</option>
                  <option value="h264">FFmpeg H.264 (Best for HEVC/AC3)</option>
                </select>
              </div>

              <div className="form-field">
                <label className="form-label">Default Video Quality</label>
                <select
                  className="select-input"
                  value={defaultQuality}
                  onChange={(e) => setDefaultQuality(e.target.value as VideoQuality)}
                >
                  <option value="original">Original Quality (Direct Stream)</option>
                  <option value="1080p">1080p Full HD (Transcode)</option>
                  <option value="720p">720p HD (Transcode)</option>
                  <option value="480p">480p SD (Transcode)</option>
                  <option value="360p">360p Data Saver (Transcode)</option>
                </select>
              </div>
            </div>

            <div className="form-grid form-grid-2">
              <div className="form-field">
                <label className="form-label">Live TV Format (Xtream)</label>
                <select
                  className="select-input"
                  value={liveFormat}
                  onChange={(e) => setLiveFormat(e.target.value as 'ts' | 'm3u8')}
                >
                  <option value="ts">MPEG-TS (.ts)</option>
                  <option value="m3u8">HLS (.m3u8)</option>
                </select>
              </div>
            </div>

            <div className="form-field">
              <label className="form-label">HTTP User-Agent</label>
              <input
                type="text"
                className="text-input"
                value={userAgent}
                onChange={(e) => setUserAgent(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label className="form-label">Bundled / Custom FFmpeg Binary</label>
              <div className="input-row">
                <input
                  type="text"
                  className="text-input"
                  value={settings.ffmpegPath || tools?.ffmpegPath || 'Auto-detected'}
                  readOnly
                />
                <button type="button" className="btn" onClick={onPickFfmpegFile}>
                  <Wrench size={15} />
                  Select ffmpeg.exe
                </button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                Bundled FFmpeg: {tools?.ffmpegPath ? 'Ready' : 'Not found'} • Optional VLC: {tools?.vlcPath ? 'Installed' : 'Not detected'}
              </div>
            </div>

            <div>
              <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
                {saving ? 'Saving...' : 'Save Playback & Storage Settings'}
              </button>
            </div>
          </div>
        </div>

        <div className="panel">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, gap: 12 }}>
            <h3 style={{ marginBottom: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldAlert size={16} color="var(--accent)" />
              Parental Controls & Hidden Categories
            </h3>
            {parentalLocked && onRequestParentalUnlock && (
              <button type="button" className="btn btn-sm btn-primary" onClick={onRequestParentalUnlock}>
                <Unlock size={13} />
                Unlock to Edit
              </button>
            )}
          </div>

          <div className="form-grid" style={{ gap: 14 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={parentalEnabled}
                disabled={parentalLocked}
                onChange={(e) => setParentalEnabled(e.target.checked)}
              />
              <span>Enable Parental Lock (hide protected & adult categories behind a 4-digit PIN)</span>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoHideAdult}
                disabled={parentalLocked}
                onChange={(e) => setAutoHideAdult(e.target.checked)}
              />
              <span>Auto-hide Adult / 18+ / XXX categories when locked</span>
            </label>

            <div className="form-field" style={{ maxWidth: 220 }}>
              <label className="form-label">Parental PIN (4-6 digits)</label>
              <input
                type="password"
                className="text-input"
                maxLength={6}
                disabled={parentalLocked}
                value={parentalPin}
                onChange={(e) => setParentalPin(e.target.value.replace(/\D/g, ''))}
              />
            </div>

            <div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleSaveParental}
                disabled={saving || parentalLocked}
              >
                <Lock size={14} />
                {parentalLocked ? 'Unlock Parental Controls First' : 'Save Parental Settings'}
              </button>
            </div>

            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8, color: 'var(--text-secondary)' }}>
                Manually Hidden Categories ({hiddenEntries.length})
              </div>
              {hiddenEntries.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  No categories hidden yet. Click the eye icon next to any category in Live TV, Movies, or Series to hide it.
                </div>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {hiddenEntries.map((item) => {
                    const label = categoryNames?.get(`${item.section}:${item.id}`) || `#${item.id}`;
                    return (
                      <span
                        key={`${item.section}:${item.id}`}
                        className="chip"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                      >
                        <span style={{ textTransform: 'uppercase', color: 'var(--accent)', fontSize: 10 }}>
                          {item.section}
                        </span>
                        <span>{label}</span>
                        <button
                          type="button"
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: '#fda4af',
                            cursor: 'pointer',
                            fontWeight: 700,
                            padding: 0
                          }}
                          title="Unhide category"
                          onClick={() => handleUnhide(item.section, item.id)}
                        >
                          ×
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Viewer Profiles */}
        <div className="panel">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Users size={16} color="var(--accent)" />
            User Profiles (Separate Favorites &amp; Watch History)
          </h3>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 14 }}>
            Create profiles for family members or Kids mode. Each profile keeps its own Favorites and Continue Watching history.
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
            {(settings.profiles || []).map((prof: UserProfile) => {
              const active = prof.id === (settings.activeProfileId || 'default');
              return (
                <div
                  key={prof.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 12px',
                    borderRadius: 12,
                    border: active ? '1px solid var(--accent)' : '1px solid rgba(255,255,255,0.1)',
                    background: active ? 'rgba(56,189,248,0.14)' : 'rgba(255,255,255,0.03)'
                  }}
                >
                  <span className="profile-avatar-badge" style={{ width: 28, height: 28, fontSize: 15, background: prof.color || '#38bdf8' }}>
                    {prof.avatar || '👤'}
                  </span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>
                      {prof.name}
                      {prof.isKids ? ' (Kids)' : ''}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {active ? 'Active Profile' : 'Click Switch to use'}
                    </div>
                  </div>
                  {!active && onSwitchProfile && (
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => onSwitchProfile(prof.id)}>
                      Switch
                    </button>
                  )}
                  {prof.id !== 'default' && (
                    <button
                      type="button"
                      className="icon-btn"
                      title="Delete profile"
                      onClick={() => handleDeleteProfile(prof.id)}
                    >
                      <Trash2 size={13} color="#fb7185" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
            <input
              type="text"
              className="text-input"
              placeholder="New profile name (e.g. Kids, Alex)"
              value={newProfileName}
              onChange={(e) => setNewProfileName(e.target.value)}
              style={{ width: 210 }}
            />
            <select
              className="select-input"
              value={newProfileAvatar}
              onChange={(e) => setNewProfileAvatar(e.target.value)}
              style={{ width: 72 }}
            >
              {['👤', '🎬', '⚽', '🧸', '🌟', '🎮'].map((av) => (
                <option key={av} value={av}>{av}</option>
              ))}
            </select>
            <select
              className="select-input"
              value={newProfileColor}
              onChange={(e) => setNewProfileColor(e.target.value)}
              style={{ width: 110 }}
            >
              <option value="#38bdf8">Cyan</option>
              <option value="#818cf8">Indigo</option>
              <option value="#10b981">Emerald</option>
              <option value="#f59e0b">Amber</option>
              <option value="#ec4899">Rose</option>
            </select>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={newProfileKids} onChange={(e) => setNewProfileKids(e.target.checked)} />
              Kids Mode
            </label>
            <button type="button" className="btn btn-sm btn-primary" onClick={handleCreateProfile}>
              <UserPlus size={14} />
              Add Profile
            </button>
          </div>
        </div>

        {/* Rich Metadata (TMDB) & Online Subtitles */}
        <div className="panel">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <KeyRound size={16} color="var(--accent)" />
            TMDB Metadata &amp; Online Subtitles Integrations
          </h3>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 14 }}>
            Add your free TMDB API key (or Read Access Token) to unlock HD movie/series backdrops, actor cast lists, trailers, and similar recommendations. Online subtitle search already works out-of-the-box with an optional OpenSubtitles API key.
          </div>

          <div className="form-grid" style={{ gap: 12 }}>
            <div className="form-field">
              <label className="form-label">TMDB API Key or Bearer Token (Optional)</label>
              <input
                type="password"
                className="text-input"
                placeholder="Paste TMDB v3 API Key or v4 Read Access Token"
                value={tmdbKey}
                onChange={(e) => setTmdbKey(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label className="form-label">OpenSubtitles.com API Key (Optional — free providers also built-in)</label>
              <input
                type="password"
                className="text-input"
                placeholder="Optional OpenSubtitles v1 Api-Key"
                value={openSubKey}
                onChange={(e) => setOpenSubKey(e.target.value)}
              />
            </div>

            <div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving}
                onClick={() =>
                  onSaveSettings({
                    tmdbApiKey: tmdbKey.trim(),
                    openSubtitlesApiKey: openSubKey.trim()
                  })
                }
              >
                Save API Integration Keys
              </button>
            </div>
          </div>
        </div>

        {/* Software Auto Updates */}
        <div className="panel">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={16} color="var(--accent)" />
            Software Updates &amp; Auto-Update (تحديث البرنامج)
          </h3>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 14 }}>
            Update your Anubis Player installation with the latest UI improvements, 4K library filters, and performance optimizations with a single click without uninstalling or downloading anything again.
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={updatingApp}
              onClick={handleRunAutoUpdate}
            >
              <Sparkles size={14} className={updatingApp ? 'spin' : ''} />
              {updatingApp ? 'Applying Updates...' : 'Auto Update Now (تحديث البرنامج الآن)'}
            </button>
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Anubis Player PC Edition • No reinstall needed
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
