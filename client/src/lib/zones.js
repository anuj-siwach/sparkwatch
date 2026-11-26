// Browsers differ on IANA names (Chromium still lists Asia/Calcutta). Normalise to the modern names people look for.
const ALIAS = { 'Asia/Calcutta': 'Asia/Kolkata', 'Asia/Katmandu': 'Asia/Kathmandu', 'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Europe/Kiev': 'Europe/Kyiv', 'Asia/Rangoon': 'Asia/Yangon' };
const valid = (z) => { try { new Intl.DateTimeFormat('en', { timeZone: z }); return true; } catch { return false; } };
const raw = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return []; } })();

export const ZONES = [...new Set([...raw.map((z) => ALIAS[z] || z), ...Object.values(ALIAS), 'UTC'])].filter(valid).sort();
export const normalizeZone = (z) => ALIAS[z] || z;
export function guessZone() {
  const z = normalizeZone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata');
  return ZONES.includes(z) ? z : 'Asia/Kolkata';
}
