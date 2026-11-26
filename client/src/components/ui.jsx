import { cloneElement, isValidElement, useEffect, useId, useRef } from 'react';

const PATHS = {
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z', chart: 'M3 3v18h18M7 15l4-4 3 3 5-6', plug: 'M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 21a2 2 0 0 0 4 0', target: 'M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 12m-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0M12 12h.01',
  trophy: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3', file: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h6',
  build: 'M4 21V5l8-3 8 3v16M9 21v-4h6v4M9 9h.01M15 9h.01M9 13h.01M15 13h.01', gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z',
  menu: 'M4 6h16M4 12h16M4 18h16', sun: 'M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5', moon: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z',
  monitor: 'M3 4h18v12H3zM8 20h8M12 16v4', logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9', bolt: 'M13 2L4 14h7l-1 8 9-12h-7z', drop: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z', x: 'M6 6l12 12M18 6L6 18',
};
export const Icon = ({ name, size = 18 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>;

export const Spinner = ({ label = 'Loading' }) => <div className="center" role="status"><span className="spinner" /><span className="sr-only">{label}</span></div>;
export const Notice = ({ kind = 'info', children }) => <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}</div>;
export const ErrorBox = ({ error, retry }) => error ? <Notice kind="error"><div className="row"><span className="grow">{error.message}</span>{retry && <button className="btn sm ghost" onClick={retry}>Try again</button>}</div></Notice> : null;
export const Empty = ({ title, children, action }) => <div className="empty"><strong>{title}</strong>{children && <span>{children}</span>}{action}</div>;
export const Badge = ({ kind = '', children, title }) => <span className={`badge ${kind}`} title={title}>{children}</span>;
export const SourceBadge = ({ source }) => <Badge kind={source === 'simulated' ? 'sim warn' : ''} title={source === 'simulated' ? 'Synthetic data for testing' : undefined}>{source}</Badge>;

/** Label + control + hint. The label is linked by htmlFor (not wrapping) so the accessible name stays clean. */
export function Field({ label, hint, children, ...rest }) {
  const id = useId();
  const control = isValidElement(children) ? cloneElement(children, { id, 'aria-describedby': hint ? `${id}-hint` : undefined }) : children;
  return <div className="field" {...rest}><label htmlFor={id}>{label}</label>{control}{hint && <span className="hint" id={`${id}-hint`}>{hint}</span>}</div>;
}

export function Segmented({ label, value, onChange, options }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([v, text]) => <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>)}</div>;
}

export function Tabs({ value, onChange, tabs }) {
  return <div className="tabs" role="tablist">{tabs.map(([v, text]) => <button key={v} role="tab" aria-selected={value === v} onClick={() => onChange(v)}>{text}</button>)}</div>;
}

export function Pagination({ data, onPage }) {
  if (!data || data.pages <= 1) return null;
  return <div className="row" style={{ justifyContent: 'space-between', marginTop: 12 }}>
    <span className="muted small">Page {data.page} of {data.pages} ({data.total} total)</span>
    <span className="row"><button className="btn sm ghost" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>Previous</button><button className="btn sm ghost" disabled={data.page >= data.pages} onClick={() => onPage(data.page + 1)}>Next</button></span>
  </div>;
}

export function Modal({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const prev = document.activeElement; ref.current?.focus();
    const esc = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('keydown', esc); prev?.focus?.(); };
  }, [onClose]);
  return <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div className="modal stack" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
      <div className="row"><h2 className="grow">{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button></div>{children}
    </div>
  </div>;
}

export const PageHead = ({ title, children }) => <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ fontSize: '1.3rem' }}>{title}</h2><div className="row">{children}</div></div>;
