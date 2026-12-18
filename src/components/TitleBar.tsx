import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Globe,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Sparkles,
  Square,
  Tv,
  Unlock,
  X
} from 'lucide-react';
import { NavTab, Playlist, UserProfile } from '../types/iptv';

interface TitleBarProps {
  activePlaylist: Playlist | null;
  activeTab: NavTab;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  globalSearchMode?: boolean;
  onToggleGlobalSearch?: () => void;
  parentalEnabled?: boolean;
  parentalUnlocked?: boolean;
  onToggleParentalLock?: () => void;
  profiles?: UserProfile[];
  activeProfileId?: string;
  onSwitchProfile?: (profileId: string) => void;
  onManageProfiles?: () => void;
  onRefreshCatalog: () => void;
  isRefreshing: boolean;
  activeDownloadsCount: number;
  onOpenDownloads: () => void;
  onOpenSync: () => void;
  onOpenAddPlaylist: () => void;
  disableDrag?: boolean;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  activePlaylist,
  activeTab,
  searchQuery,
  onSearchChange,
  globalSearchMode = false,
  onToggleGlobalSearch,
  parentalEnabled = false,
  parentalUnlocked = true,
  onToggleParentalLock,
  profiles = [],
  activeProfileId = 'default',
  onSwitchProfile,
  onManageProfiles,
  onRefreshCatalog,
  isRefreshing,
  activeDownloadsCount,
  onOpenDownloads,
  onOpenSync,
  onOpenAddPlaylist,
  disableDrag = false
}) => {
  const [isMaximized, setIsMaximized] = useState(false);
  const [showProfilesMenu, setShowProfilesMenu] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  const handleAutoUpdate = async () => {
    if (isUpdating) return;
    setIsUpdating(true);
    try {
      const res = await window.iptvAPI.applyUpdate();
      alert(res?.message || 'Anubis Player updated and refreshed successfully!');
    } catch (err: any) {
      alert(`Auto-update: ${err?.message || err}`);
    } finally {
      setIsUpdating(false);
    }
  };

  const currentProfile =
    profiles.find((p) => p.id === activeProfileId) ||
    profiles[0] || { id: 'default', name: 'Main Profile', avatar: '👤', color: '#38bdf8' };

  useEffect(() => {
    window.iptvAPI.windowIsMaximized().then(setIsMaximized).catch(() => {});
    const unsub = window.iptvAPI.onWindowMaximizedChange(setIsMaximized);
    return unsub;
  }, []);

  return (
    <header className={`titlebar ${disableDrag ? 'drag-disabled' : ''}`}>
      <div className="titlebar-left">
        <div className="brand">
          <div className="brand-icon">
            <Tv size={16} strokeWidth={2.5} />
          </div>
          <span>Anubis Player</span>
        </div>

        {activePlaylist && (
          <button
            type="button"
            className="playlist-pill no-drag"
            onClick={onOpenAddPlaylist}
            title="Switch or add IPTV playlist"
          >
            <span>{activePlaylist.name}</span>
          </button>
        )}

        {profiles.length > 0 && onSwitchProfile && (
          <div className="profile-switcher-wrap no-drag">
            <button
              type="button"
              className="profile-pill"
              onClick={() => setShowProfilesMenu((v) => !v)}
              title="Switch Viewer Profile (scopes Favorites & History)"
            >
              <span className="profile-avatar-badge" style={{ background: currentProfile.color || '#38bdf8' }}>
                {currentProfile.avatar || currentProfile.name[0]?.toUpperCase() || '👤'}
              </span>
              <span>{currentProfile.name}</span>
              <ChevronDown size={13} />
            </button>
            {showProfilesMenu && (
              <div className="profile-dropdown">
                {profiles.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`profile-dropdown-item ${p.id === currentProfile.id ? 'active' : ''}`}
                    onClick={() => {
                      setShowProfilesMenu(false);
                      onSwitchProfile(p.id);
                    }}
                  >
                    <span className="profile-avatar-badge" style={{ background: p.color || '#38bdf8' }}>
                      {p.avatar || p.name[0]?.toUpperCase() || '👤'}
                    </span>
                    <span style={{ flex: 1 }}>
                      {p.name}
                      {p.isKids ? ' (Kids)' : ''}
                    </span>
                    {p.id === currentProfile.id && <Check size={13} />}
                  </button>
                ))}
                {onManageProfiles && (
                  <button
                    type="button"
                    className="profile-dropdown-item"
                    style={{ borderTop: '1px solid rgba(255,255,255,0.08)', marginTop: 2, color: 'var(--accent)' }}
                    onClick={() => {
                      setShowProfilesMenu(false);
                      onManageProfiles();
                    }}
                  >
                    Manage Profiles in Settings...
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="titlebar-center no-drag" style={{ gap: 6 }}>
        {activePlaylist && (
          <>
            <div className="search-box" style={{ flex: 1 }}>
              <Search size={15} />
              <input
                type="text"
                placeholder={
                  globalSearchMode
                    ? 'Search the whole library…'
                    : activeTab === 'series' ? 'Search series…'
                    : activeTab === 'vod' ? 'Search movies…'
                    : activeTab === 'live' ? 'Search channels…' : 'Search the library…'
                }
                aria-label="Search media"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="search-clear"
                  onClick={() => onSearchChange('')}
                  title="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {onToggleGlobalSearch && (
              <button
                type="button"
                className={`btn btn-sm ${globalSearchMode ? 'btn-primary' : ''}`}
                style={{ flexShrink: 0, height: 34 }}
                onClick={onToggleGlobalSearch}
                title="Toggle Global Search across Live TV, Movies & Series"
              >
                <Globe size={14} />
                <span>All</span>
              </button>
            )}
          </>
        )}
      </div>

      <div className="titlebar-right no-drag">
        {activePlaylist && (
          <>
            {parentalEnabled && onToggleParentalLock && (
              <button
                type="button"
                className={`icon-btn ${!parentalUnlocked ? 'rec-active' : 'fav-active'}`}
                onClick={onToggleParentalLock}
                title={parentalUnlocked ? 'Lock Parental Controls' : 'Unlock Parental Controls with PIN'}
              >
                {parentalUnlocked ? <Unlock size={15} color="var(--success)" /> : <Lock size={15} />}
              </button>
            )}

            <button
              type="button"
              className="icon-btn"
              onClick={onRefreshCatalog}
              title="Refresh playlist catalog"
              disabled={isRefreshing}
            >
              <RefreshCw size={15} className={isRefreshing ? 'spin' : ''} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={handleAutoUpdate}
              title={isUpdating ? 'Applying Auto Update...' : 'Auto Update / تحديث البرنامج'}
              disabled={isUpdating}
              style={{ color: '#38bdf8' }}
            >
              <Sparkles size={15} className={isUpdating ? 'spin' : ''} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={onOpenSync}
              title="Phone & Smart TV Sync"
            >
              <Smartphone size={15} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={onOpenDownloads}
              title="Downloads & Offline Library"
              style={{ position: 'relative' }}
            >
              <Download size={15} />
              {activeDownloadsCount > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: -4,
                    right: -4,
                    minWidth: 16,
                    height: 16,
                    padding: '0 4px',
                    borderRadius: 99,
                    background: 'var(--accent)',
                    color: '#04131a',
                    fontSize: 10,
                    fontWeight: 800,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  {activeDownloadsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={onOpenAddPlaylist}
            >
              <Plus size={14} />
              <span>Add Playlist</span>
            </button>
          </>
        )}

        <div className="win-controls">
          <button
            type="button"
            className="win-btn"
            aria-label="Minimize"
            onClick={() => window.iptvAPI.windowMinimize()}
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            className="win-btn"
            aria-label={isMaximized ? 'Restore' : 'Maximize'}
            onClick={() => window.iptvAPI.windowMaximizeToggle().then(setIsMaximized).catch(() => {})}
          >
            {isMaximized ? <Copy size={13} /> : <Square size={12} />}
          </button>
          <button
            type="button"
            className="win-btn close"
            aria-label="Close"
            onClick={() => window.iptvAPI.windowClose()}
          >
            <X size={15} />
          </button>
        </div>
      </div>
    </header>
  );
};
