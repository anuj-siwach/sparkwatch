import { useState } from 'react';
import { useAuth } from '../lib/auth.jsx';
import { Field, Notice, Tabs } from '../components/ui.jsx';

import { ZONES, guessZone } from '../lib/zones.js';

export default function Login() {
  const { signIn } = useAuth();
  const [tab, setTab] = useState('login');
  const [f, setF] = useState({ name: '', email: '', password: '', joinCode: '', communityName: '', timezone: guessZone() });
  const [err, setErr] = useState(null), [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (tab === 'login') await signIn('/auth/login', { email: f.email, password: f.password });
      else if (tab === 'join') await signIn('/auth/register', { name: f.name, email: f.email, password: f.password, joinCode: f.joinCode });
      else await signIn('/auth/register-community', { name: f.name, email: f.email, password: f.password, communityName: f.communityName, timezone: f.timezone });
    } catch (x) { setErr(x); setBusy(false); }
  }
  return (
    <div className="login"><div className="card">
      <div><div className="row" style={{ gap: 8 }}><svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#17324d" /><path d="M18 4 8 18h7l-1 10 10-14h-7z" fill="#F2B705" /></svg><h1>SparkWatch</h1></div><p className="muted" style={{ marginTop: 6 }}>See where your electricity and water go, and catch waste before the bill does.</p></div>
      <Tabs value={tab} onChange={(t) => { setTab(t); setErr(null); }} tabs={[['login', 'Sign in'], ['join', 'Join'], ['create', 'New community']]} />
      <form className="form" onSubmit={submit}>
        {tab !== 'login' && <Field label="Your name"><input required minLength={2} value={f.name} onChange={set('name')} autoComplete="name" /></Field>}
        {tab === 'create' && <Field label="Community name" hint="A campus, society or group of buildings"><input required minLength={2} value={f.communityName} onChange={set('communityName')} /></Field>}
        {tab === 'join' && <Field label="Community code" hint="Ask your facility manager or admin"><input required value={f.joinCode} onChange={set('joinCode')} autoCapitalize="characters" /></Field>}
        <Field label="Email"><input type="email" required value={f.email} onChange={set('email')} autoComplete="email" /></Field>
        <Field label="Password" hint={tab === 'login' ? undefined : 'At least 8 characters, with a letter and a number'}><input type="password" required minLength={tab === 'login' ? 1 : 8} value={f.password} onChange={set('password')} autoComplete={tab === 'login' ? 'current-password' : 'new-password'} /></Field>
        {tab === 'create' && <Field label="Time zone" hint="Used for daily and monthly totals"><select value={f.timezone} onChange={set('timezone')}>{ZONES.map((z) => <option key={z}>{z}</option>)}</select></Field>}
        {err && <Notice kind="error">{err.message}</Notice>}
        <button className="btn" disabled={busy}>{busy ? 'Please wait…' : tab === 'login' ? 'Sign in' : tab === 'join' ? 'Create my account' : 'Create community'}</button>
      </form>
    </div></div>
  );
}
