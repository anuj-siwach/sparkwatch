import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

/** Fetch on mount / when deps change (deps must be primitives). Keeps previous data while reloading; ignores stale responses. */
export function useFetch(fn, deps) {
  const [tick, setTick] = useState(0);
  const key = JSON.stringify([...deps, tick]);
  const [res, setRes] = useState({ key: null, data: null, error: null });
  const fnRef = useRef(fn);
  useEffect(() => { fnRef.current = fn; });
  useEffect(() => {
    let live = true;
    fnRef.current().then((data) => live && setRes({ key, data, error: null }), (error) => live && setRes((s) => ({ key, data: s.data, error })));
    return () => { live = false; };
  }, [key]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: res.data, error: res.key === key ? res.error : null, loading: res.key !== key, reload };
}

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [list, setList] = useState([]);
  const push = useCallback((message, kind = 'ok') => {
    const id = Math.random();
    setList((l) => [...l.slice(-3), { id, message, kind }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), kind === 'error' ? 7000 : 4000);
  }, []);
  return <ToastCtx.Provider value={push}>{children}<div className="toasts" role="status" aria-live="polite">{list.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.message}</div>)}</div></ToastCtx.Provider>;
}

import { api } from './api.js';
/** Structure tree scoped to the current user, plus flat lookups. */
export function useTree() {
  const r = useFetch(() => api('/structure/tree'), []);
  const buildings = r.data?.buildings || [];
  const units = buildings.flatMap((b) => b.floors.flatMap((f) => f.units.map((u) => ({ ...u, buildingName: b.name }))));
  return { ...r, buildings, units };
}
