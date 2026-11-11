import React from 'react';
import {
  Tv,
  Film,
  Clapperboard,
  Download,
  Heart,
  Home,
  Clock,
  Users,
  Settings
} from 'lucide-react';
import { NavTab } from '../types/iptv';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  counts: {
    live: number;
    vod: number;
    series: number;
    activeDownloads: number;
    favorites: number;
    history: number;
  };
}

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, onSelectTab, counts }) => {
  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    accentBadge?: boolean;
  }> = [
    { id: 'home', label: 'Home', icon: <Home size={17} /> },
    { id: 'live', label: 'Live TV', icon: <Tv size={17} />, badge: counts.live },
    { id: 'vod', label: 'Movies', icon: <Film size={17} />, badge: counts.vod },
    { id: 'series', label: 'Series', icon: <Clapperboard size={17} />, badge: counts.series },
    {
      id: 'downloads',
      label: 'Downloads',
      icon: <Download size={17} />,
      badge: counts.activeDownloads > 0 ? counts.activeDownloads : undefined,
      accentBadge: counts.activeDownloads > 0
    },
    { id: 'favorites', label: 'Favorites', icon: <Heart size={17} />, badge: counts.favorites || undefined },
    { id: 'history', label: 'Recently Watched', icon: <Clock size={17} />, badge: counts.history || undefined }
  ];

  return (
    <aside className="sidebar">
      <div className="nav-section-label">Watch & Download</div>
      {navItems.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`nav-item ${activeTab === item.id ? 'active' : ''}`}
          onClick={() => onSelectTab(item.id)}
        >
          {item.icon}
          <span>{item.label}</span>
          {item.badge !== undefined && (
            <span className={`nav-badge ${item.accentBadge ? 'accent' : ''}`}>
              {item.badge.toLocaleString()}
            </span>
          )}
        </button>
      ))}

      <div className="sidebar-footer">
        <div className="nav-section-label" style={{ paddingTop: 4 }}>
          Account & App
        </div>
        <button
          type="button"
          className={`nav-item ${activeTab === 'playlists' ? 'active' : ''}`}
          onClick={() => onSelectTab('playlists')}
        >
          <Users size={17} />
          <span>Playlists</span>
        </button>
        <button
          type="button"
          className={`nav-item ${activeTab === 'settings' ? 'active' : ''}`}
          onClick={() => onSelectTab('settings')}
        >
          <Settings size={17} />
          <span>Settings</span>
        </button>
      </div>
    </aside>
  );
};
