import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, authCall, logoutCall, refreshSession, setAuthLostHandler } from './api.js';
import { useTheme } from './theme.jsx';

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [community, setCommunity] = useState(null);
  const [hint] = useState(() => document.cookie.includes('sw_session=1')); // a session may exist: try a silent refresh
  const [booting, setBooting] = useState(hint);
  const { setMode } = useTheme();

  const load = useCallback(async (u) => {
    setUser(u);
    if (u.theme) setMode(u.theme, { persistRemote: false });
    setCommunity(await api('/settings'));
  }, [setMode]);

  useEffect(() => {
    setAuthLostHandler(() => { setUser(null); setCommunity(null); });
    if (!hint) return;
    refreshSession().then((d) => load(d.user)).catch(() => {}).finally(() => setBooting(false));
  }, [load, hint]);

  const value = useMemo(() => ({
    user, community, booting,
    isStaff: user?.role === 'admin' || user?.role === 'manager', isAdmin: user?.role === 'admin',
    reloadCommunity: async () => setCommunity(await api('/settings')),
    updateUser: (patch) => setUser((u) => ({ ...u, ...patch })),
    async signIn(path, body) { const d = await authCall(path, body); await load(d.user); },
    async signOut() { await logoutCall(); setUser(null); setCommunity(null); },
  }), [user, community, booting, load]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
