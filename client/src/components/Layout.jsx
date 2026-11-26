import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { useTheme } from '../lib/theme.jsx';
import { api } from '../lib/api.js';
import { Icon } from './ui.jsx';

const NAV = [
  ['/', 'Dashboard', 'grid'], ['/usage', 'Usage', 'chart'], ['/readings', 'Readings', 'plug'], ['/alerts', 'Alerts', 'bell'],
  ['/targets', 'Targets', 'target'], ['/challenges', 'Eco challenges', 'trophy'], ['/reports', 'Reports', 'file'], ['/setup', 'Setup', 'build'], ['/settings', 'Settings', 'gear'],
];
const TITLES = Object.fromEntries([...NAV.map(([p, t]) => [p, t]), ['/notifications', 'Notifications']]);

export default function Layout() {
  const { user, community, signOut, isStaff } = useAuth();
  const { mode, setMode } = useTheme();
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const { pathname } = useLocation();
  useEffect(() => { document.title = `${TITLES[pathname] || 'SparkWatch'} · SparkWatch`; }, [pathname]);
  useEffect(() => {
    let live = true;
    const poll = () => api('/notifications/unread-count').then((d) => live && setUnread(d.unread)).catch(() => {});
    poll(); const id = setInterval(poll, 60_000);
    const onVis = () => document.visibilityState === 'visible' && poll();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('sw-notifications-changed', poll);
    return () => { live = false; clearInterval(id); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('sw-notifications-changed', poll); };
  }, []);
  const next = { light: 'dark', dark: 'system', system: 'light' }[mode];
  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <aside className={`side${open ? ' open' : ''}`}>
        <div className="brand"><svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#0d141a" stroke="#ffffff33" /><path d="M18 4 8 18h7l-1 10 10-14h-7z" fill="#F2B705" /></svg>SparkWatch</div>
        <nav className="nav" aria-label="Main" onClick={() => setOpen(false)}>
          {NAV.filter(([to]) => to !== '/setup' || isStaff).map(([to, label, icon]) => <NavLink key={to} to={to} end={to === '/'}><Icon name={icon} />{label}</NavLink>)}
        </nav>
        <div className="who"><div style={{ fontWeight: 650 }}>{user.name}</div><div style={{ opacity: .8 }}>{user.role} · {community?.name}</div>
          <button className="btn ghost sm" style={{ marginTop: 10, color: 'inherit', borderColor: 'rgb(255 255 255 / .3)' }} onClick={signOut}><Icon name="logout" size={15} />Sign out</button></div>
      </aside>
      <div className="main">
        <header className="top">
          <button className="icon-btn menu-btn" onClick={() => setOpen(true)} aria-label="Open menu"><Icon name="menu" /></button>
          <h1 className="grow">{TITLES[pathname] || 'SparkWatch'}</h1>
          <button className="icon-btn" onClick={() => setMode(next)} aria-label={`Theme: ${mode}. Switch to ${next}`} title={`Theme: ${mode}`}><Icon name={mode === 'dark' ? 'moon' : mode === 'light' ? 'sun' : 'monitor'} /></button>
          <NavLink to="/notifications" className="icon-btn" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}><Icon name="bell" />{unread > 0 && <span className="badge-dot">{unread > 99 ? '99+' : unread}</span>}</NavLink>
        </header>
        <main id="main" className="content" tabIndex={-1}><Outlet /></main>
      </div>
    </div>
  );
}
