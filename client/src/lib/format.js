const nf = new Map();
export function fmtNum(n, digits = 0) {
  if (n === null || n === undefined || Number.isNaN(n)) return '–';
  const k = digits; if (!nf.has(k)) nf.set(k, new Intl.NumberFormat(undefined, { maximumFractionDigits: k, minimumFractionDigits: 0 }));
  return nf.get(k).format(n);
}
export const fmtMoney = (n, cur = 'INR') => (n === null || n === undefined ? '–' : new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n));
export const fmtPct = (n) => (n === null || n === undefined ? '–' : `${n > 0 ? '+' : ''}${fmtNum(n, 1)}%`);

export const fmtDateTime = (d, tz) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }).format(new Date(d));
export const fmtDate = (d, tz) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: tz }).format(new Date(d));

/** Label for a chart bucket start. */
export function fmtBucket(d, period, tz) {
  const o = { hourly: { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }, daily: { day: 'numeric', month: 'short' }, weekly: { day: 'numeric', month: 'short' }, monthly: { month: 'short', year: '2-digit' }, yearly: { year: 'numeric' } }[period];
  return new Intl.DateTimeFormat(undefined, { ...o, timeZone: tz }).format(new Date(d));
}

function parts(d, tz) {
  const o = {};
  for (const p of new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d)) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return o;
}
const offset = (d, tz) => { const p = parts(d, tz); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(d.getTime() / 1000) * 1000; };

/** Wall-clock time in `tz` -> UTC instant. */
export function zonedToUtc(y, mo, d, h, mi, tz) {
  const g = Date.UTC(y, mo - 1, d, h, mi, 0);
  let t = g - offset(new Date(g), tz);
  t = g - offset(new Date(t), tz);
  return new Date(t);
}
/** "YYYY-MM-DD" (date input) or "YYYY-MM-DDTHH:mm" (datetime-local) in the community timezone -> Date. */
export function inputToDate(v, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(v || '');
  return m ? zonedToUtc(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), tz) : null;
}
/** Date -> "YYYY-MM-DD" / "YYYY-MM-DDTHH:mm" as seen in `tz`. */
export function dateToInput(d, tz, withTime = false) {
  const p = parts(d, tz), z = (n) => String(n).padStart(2, '0');
  const day = `${p.year}-${z(p.month)}-${z(p.day)}`;
  return withTime ? `${day}T${z(p.hour)}:${z(p.minute)}` : day;
}
export const addDays = (d, n, tz) => { const p = parts(d, tz); return zonedToUtc(p.year, p.month, p.day + n, 0, 0, tz); };
