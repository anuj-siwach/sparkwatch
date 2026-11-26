import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fmtBucket, fmtNum } from '../lib/format.js';

const tip = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, color: 'var(--ink)', fontSize: 13 };

export default function UsageChart({ series, period, tz, utility, unit, height = 280 }) {
  const data = series.map((s) => ({ label: fmtBucket(s.start, period, tz), total: s.total, sim: s.simulatedReadings, readings: s.readings }));
  const fill = utility === 'electricity' ? 'var(--elec-fill)' : 'var(--water-fill)';
  const peak = data.reduce((m, d) => Math.max(m, d.total), 0);
  return (
    <div role="img" aria-label={`${utility} usage by ${period.replace('ly', '')}, ${data.length} points, peak ${fmtNum(peak, 1)} ${unit}. A table of the values follows the chart.`} style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--line)" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: 'var(--muted)', fontSize: 12 }} stroke="var(--line)" minTickGap={18} />
          <YAxis tick={{ fill: 'var(--muted)', fontSize: 12 }} stroke="var(--line)" width={52} tickFormatter={(v) => fmtNum(v, 0)} />
          <Tooltip contentStyle={tip} cursor={{ fill: 'var(--surface-2)' }} formatter={(v, _n, p) => [`${fmtNum(v, 2)} ${unit}${p.payload.sim ? ` (${p.payload.sim} simulated readings)` : ''}`, 'Usage']} />
          <Bar dataKey="total" fill={fill} radius={[3, 3, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
