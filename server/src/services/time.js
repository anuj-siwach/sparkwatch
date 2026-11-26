/** Timezone helpers. All timestamps are stored as UTC instants; communities define a display/bucketing timezone. */
const cache = new Map();
const fmt = (tz) => {
  let f = cache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    cache.set(tz, f);
  }
  return f;
};
const pad = (n) => String(n).padStart(2, '0');

export function localParts(d, tz) {
  const o = {};
  for (const p of fmt(tz).formatToParts(d)) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return o;
}
export const dayKey = (d, tz) => { const p = localParts(d, tz); return `${p.year}-${pad(p.month)}-${pad(p.day)}`; };
const offsetMs = (d, tz) => { const p = localParts(d, tz); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(d.getTime() / 1000) * 1000; };

export function zonedToUtc(y, mo, d, h, mi, s, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let t = guess - offsetMs(new Date(guess), tz);
  t = guess - offsetMs(new Date(t), tz);
  return new Date(t);
}
export const startOfLocalDay = (d, tz) => { const p = localParts(d, tz); return zonedToUtc(p.year, p.month, p.day, 0, 0, 0, tz); };
export const addLocalDays = (d, n, tz) => { const p = localParts(d, tz); return zonedToUtc(p.year, p.month, p.day + n, 0, 0, 0, tz); };

const NAIVE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const OFFSET = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i;

/** ISO 8601 only. A timestamp without an offset is read in the community timezone. Returns null when invalid. */
export function parseTimestamp(raw, tz) {
  let d = null;
  if (raw instanceof Date) d = raw;
  else if (typeof raw === 'number') d = new Date(raw > 1e11 ? raw : raw * 1000);
  else if (typeof raw === 'string') {
    const s = raw.trim();
    const m = NAIVE.exec(s);
    if (m) {
      const [y, mo, da, h, mi, se] = m.slice(1).map((x) => (x === undefined ? 0 : Number(x)));
      if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59 || se > 59) return null;
      d = zonedToUtc(y, mo, da, h, mi, se, tz);
      if (localParts(d, tz).day !== da) return null; // e.g. 31 Feb
    } else if (OFFSET.test(s)) d = new Date(s.replace(' ', 'T'));
  }
  return d && !Number.isNaN(d.getTime()) ? d : null;
}
