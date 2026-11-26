import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

const Ctx = createContext(null);
export const useTheme = () => useContext(Ctx);
const read = () => { try { return localStorage.getItem('sw-theme') || 'system'; } catch { return 'system'; } };

export function ThemeProvider({ children }) {
  const [mode, setModeState] = useState(read);
  const [sys, setSys] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)'), on = (e) => setSys(e.matches);
    mq.addEventListener('change', on); return () => mq.removeEventListener('change', on);
  }, []);
  const resolved = mode === 'system' ? (sys ? 'dark' : 'light') : mode;
  useEffect(() => { document.documentElement.dataset.theme = resolved; }, [resolved]);
  const setMode = useCallback((m, { persistRemote = true } = {}) => {
    setModeState(m);
    try { localStorage.setItem('sw-theme', m); } catch { /* storage blocked: theme just won't persist */ }
    if (persistRemote) api('/auth/me', { method: 'PATCH', body: { theme: m } }).catch(() => {});
  }, []);
  const value = useMemo(() => ({ mode, resolved, setMode }), [mode, resolved, setMode]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
