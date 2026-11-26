import { useEffect, useState } from 'react';

/** Mechanical meter readout: each digit is a drum that rolls into place once on load. */
export default function Odometer({ value, decimals = 1, minDigits = 5, label }) {
  const [on, setOn] = useState(false);
  useEffect(() => { const id = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(id); }, []);
  const v = Math.max(0, value || 0), fixed = v.toFixed(decimals), [int, dec = ''] = fixed.split('.');
  const intDigits = int.padStart(minDigits, '0').split('');
  const cells = [...intDigits.map((d, i) => ({ d: +d, k: `i${i}` })), ...(decimals ? [{ sep: true, k: 'dot' }] : []), ...dec.split('').map((d, i) => ({ d: +d, dec: true, k: `d${i}` }))];
  return (
    <div className="drums" role="img" aria-label={label || `${fixed}`}>
      {cells.map((c) => c.sep ? <span key={c.k} className="drum sep" aria-hidden="true">.</span> :
        <span key={c.k} className={`drum${c.dec ? ' dec' : ''}`} aria-hidden="true">
          <span className="col" style={{ transform: `translateY(calc(${on ? c.d : 0} * -2.6rem))` }}>{[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <span key={n}>{n}</span>)}</span>
        </span>)}
    </div>
  );
}
