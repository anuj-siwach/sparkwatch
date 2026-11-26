import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useFetch, useToast } from '../lib/hooks.jsx';
import { fmtDateTime } from '../lib/format.js';
import { Badge, Empty, ErrorBox, Pagination, Spinner } from '../components/ui.jsx';

export default function Notifications() {
  const [page, setPage] = useState(1), [kind, setKind] = useState(''), [unread, setUnread] = useState(false);
  const toast = useToast(), nav = useNavigate();
  const r = useFetch(() => api('/notifications', { query: { page, limit: 15, kind, unread: unread || undefined } }), [page, kind, unread]);
  const changed = () => window.dispatchEvent(new Event('sw-notifications-changed'));
  async function open(n) {
    if (!n.readAt) { try { await api(`/notifications/${n._id}/read`, { method: 'PATCH' }); changed(); } catch { /* still navigate */ } }
    if (n.link) nav(n.link); else r.reload();
  }
  async function readAll() { try { await api('/notifications/read-all', { method: 'POST' }); changed(); r.reload(); } catch (x) { toast(x.message, 'error'); } }
  return (
    <section className="card">
      <div className="row"><select aria-label="Kind" style={{ width: 'auto' }} value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }}><option value="">All kinds</option>{['alert', 'reminder', 'target', 'challenge'].map((k) => <option key={k}>{k}</option>)}</select>
        <label className="check"><input type="checkbox" checked={unread} onChange={(e) => { setUnread(e.target.checked); setPage(1); }} />Unread only</label><span className="grow" /><button className="btn ghost" onClick={readAll} disabled={!r.data?.unread}>Mark all as read</button></div>
      <ErrorBox error={r.error} retry={r.reload} />
      {r.loading && !r.data ? <Spinner /> : r.data?.items.length ? <><div className="stack" style={{ marginTop: 14 }}>{r.data.items.map((n) => (
        <button key={n._id} className={`notif${n.readAt ? '' : ' unread'}`} style={{ textAlign: 'left', font: 'inherit', color: 'inherit', border: 0, cursor: 'pointer', width: '100%' }} onClick={() => open(n)}>
          <span className="row"><Badge kind={n.severity}>{n.kind}</Badge><strong>{n.title}</strong>{!n.readAt && <span className="sr-only">(unread)</span>}</span>{n.message && <span>{n.message}</span>}<span className="muted small">{fmtDateTime(n.createdAt)}</span></button>))}</div><Pagination data={r.data} onPage={setPage} /></> : <Empty title={unread ? 'You are all caught up' : 'No notifications yet'}>Alerts, reminders, target updates and finished challenges will show up here.</Empty>}
    </section>
  );
}
