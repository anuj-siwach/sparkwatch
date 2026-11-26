import { test, expect } from 'vitest';
import { inputToDate, dateToInput, zonedToUtc, fmtNum, fmtPct, addDays } from './format.js';

test('zoned conversion round-trips in IST and a DST zone', () => {
  expect(inputToDate('2026-11-20T10:00', 'Asia/Kolkata').toISOString()).toBe('2026-11-20T04:30:00.000Z');
  expect(dateToInput(new Date('2026-11-20T04:30:00Z'), 'Asia/Kolkata', true)).toBe('2026-11-20T10:00');
  expect(zonedToUtc(2026, 7, 1, 12, 0, 'America/New_York').toISOString()).toBe('2026-07-01T16:00:00.000Z');
  expect(zonedToUtc(2026, 1, 1, 12, 0, 'America/New_York').toISOString()).toBe('2026-01-01T17:00:00.000Z');
});
test('invalid input yields null', () => { expect(inputToDate('', 'UTC')).toBeNull(); expect(inputToDate('20/11/2026', 'UTC')).toBeNull(); });
test('local day arithmetic', () => { expect(addDays(new Date('2026-11-25T10:00:00Z'), -1, 'Asia/Kolkata').toISOString()).toBe('2026-11-23T18:30:00.000Z'); });
test('number formatting handles missing values', () => { expect(fmtNum(null)).toBe('–'); expect(fmtNum(1234.567, 1)).toMatch(/1,?234\.6/); expect(fmtPct(-5.25)).toMatch(/-5\.\d%/); expect(fmtPct(null)).toBe('–'); });

test('zone list uses modern IANA names', async () => { const { ZONES, normalizeZone } = await import('./zones.js'); expect(normalizeZone('Asia/Calcutta')).toBe('Asia/Kolkata'); expect(ZONES).toContain('Asia/Kolkata'); expect(ZONES).not.toContain('Asia/Calcutta'); });
