// Charts in plain SVG. Rules followed: one axis, recessive grid, thin bars with 4px rounded data ends
// anchored to the baseline, a 2px surface gap between stacked segments, a legend for two or more series,
// a hover/focus tooltip on every column, and a table view so colour never carries meaning alone.
// Colours come from validated palette variables in styles.css (light and dark selected separately).
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

export interface Series { key: string; label: string; color: string }
export interface Column { label: string; values: Record<string, number>; note?: string }

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** Path for a bar whose top corners are rounded (the data end); the base stays square on the axis. */
function barPath(x: number, y: number, w: number, h: number, r: number) {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="legend">
      {series.map((s) => <li key={s.key}><span className="swatch" style={{ background: s.color }} aria-hidden="true" />{s.label}</li>)}
    </ul>
  );
}

function TableView({ columns, series, format, caption }: { columns: Column[]; series: Series[]; format: (n: number) => string; caption: string }) {
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Table (scrolls sideways on small screens)">
      <table className="table compact">
        <caption className="sr-only">{caption}</caption>
        <thead><tr><th scope="col">{" "}</th>{series.map((s) => <th key={s.key} scope="col" className="num">{s.label}</th>)}{series.length > 1 && <th scope="col" className="num">Total</th>}</tr></thead>
        <tbody>
          {columns.map((c) => (
            <tr key={c.label}>
              <th scope="row">{c.label}</th>
              {series.map((s) => <td key={s.key} className="num">{format(c.values[s.key] ?? 0)}</td>)}
              {series.length > 1 && <td className="num">{format(series.reduce((a, s) => a + (c.values[s.key] ?? 0), 0))}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Wrapper with a title, legend and a chart/table switch. */
export function ChartCard({ title, sub, series, children, table, actions }: { title: string; sub?: ReactNode; series?: Series[]; children: ReactNode; table: ReactNode; actions?: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="card chart-card">
      <header className="card-head">
        <div><h2>{title}</h2>{sub && <p className="card-sub">{sub}</p>}</div>
        <div className="card-actions">
          {actions}
          <button type="button" className="btn ghost small" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>{asTable ? "Chart" : "Table"}</button>
        </div>
      </header>
      {series && series.length > 1 && !asTable && <Legend series={series} />}
      {asTable ? table : children}
    </section>
  );
}

/**
 * Vertical (optionally stacked) columns with an optional reference line (a target such as quota).
 * Hover or focus a column for its values.
 */
export function ColumnChart({ columns, series, format, height = 220, reference, ariaLabel }: {
  columns: Column[]; series: Series[]; format: (n: number) => string; height?: number; reference?: { value: number; label: string }; ariaLabel: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const clip = useId();
  // Draw at the container's real width so text stays 11px at every screen size.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => { if (e) setW(Math.max(260, Math.round(e.contentRect.width))); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = height;
  const pad = { l: 56, r: 12, t: 14, b: 26 };
  const totals = columns.map((c) => series.reduce((a, s) => a + Math.max(0, c.values[s.key] ?? 0), 0));
  const max = niceMax(Math.max(...totals, reference?.value ?? 0, 1));
  const plotH = H - pad.t - pad.b;
  const slot = (W - pad.l - pad.r) / Math.max(1, columns.length);
  const bw = Math.min(28, slot * 0.56);
  const y = (v: number) => pad.t + plotH - (v / max) * plotH;
  // With nothing to plot, draw one baseline and say so, rather than five gridlines all labelled 0.
  const empty = totals.every((t) => t === 0) && !reference?.value;
  const ticks = empty ? [0] : [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const h = hover !== null ? columns[hover] : null;
  return (
    <div className="chart" ref={box} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="group" aria-label={ariaLabel} className="chart-svg">
        <defs><clipPath id={clip}><rect x={pad.l} y={pad.t} width={W - pad.l - pad.r} height={plotH} /></clipPath></defs>
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} />
            <text className="tick" x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end">{format(t)}</text>
          </g>
        ))}
        {empty && <text className="tick" x={(pad.l + W - pad.r) / 2} y={pad.t + plotH / 2} textAnchor="middle">No values yet</text>}
        {columns.map((c, i) => {
          const x = pad.l + slot * i + (slot - bw) / 2;
          let acc = 0;
          const visible = series.filter((s) => (c.values[s.key] ?? 0) > 0);
          return (
            <g key={c.label} className={hover === i ? "col on" : "col"}>
              {visible.map((s, k) => {
                const v = c.values[s.key] ?? 0;
                const top = y(acc + v);
                const bottom = y(acc);
                acc += v;
                const isTop = k === visible.length - 1;
                // 2px surface gap between stacked segments.
                const gap = k > 0 ? 2 : 0;
                const hh = Math.max(0, bottom - top - gap);
                return isTop
                  ? <path key={s.key} d={barPath(x, top, bw, hh, 4)} fill={s.color} />
                  : <rect key={s.key} x={x} y={top} width={bw} height={hh} fill={s.color} />;
              })}
              {(slot >= 34 || i % Math.ceil(34 / slot) === 0) && <text className="tick" x={x + bw / 2} y={H - 8} textAnchor="middle">{c.label}</text>}
            </g>
          );
        })}
        <line className="baseline" x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} />
        {reference && reference.value > 0 && (
          <g className="reference">
            <line x1={pad.l} x2={W - pad.r} y1={y(reference.value)} y2={y(reference.value)} />
            <text x={pad.l + 4} y={y(reference.value) - 5} textAnchor="start">{reference.label} {format(reference.value)}</text>
          </g>
        )}
        {/* Hit targets wider than the marks; focusable for keyboard users. */}
        {columns.map((c, i) => (
          <rect key={i} className="hit" role="img" x={pad.l + slot * i} y={pad.t} width={slot} height={plotH} tabIndex={0}
            aria-label={`${c.label}: ${series.map((s) => `${s.label} ${format(c.values[s.key] ?? 0)}`).join(", ")}`}
            onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} />
        ))}
      </svg>
      {h && hover !== null && (
        <div className="tooltip" style={{ left: `${((pad.l + slot * hover + slot / 2) / W) * 100}%` }} role="presentation">
          <strong>{h.label}</strong>
          {series.map((s) => (
            <div key={s.key} className="tt-row"><span className="swatch" style={{ background: s.color }} />{s.label}<b>{format(h.values[s.key] ?? 0)}</b></div>
          ))}
          {series.length > 1 && <div className="tt-row total">Total<b>{format(totals[hover] ?? 0)}</b></div>}
          {h.note && <div className="tt-note">{h.note}</div>}
        </div>
      )}
    </div>
  );
}

export function ColumnTable(props: { columns: Column[]; series: Series[]; format: (n: number) => string; caption: string }) {
  return <TableView {...props} />;
}

/** Horizontal bars, labelled directly (name on the left, value on the right). One series. */
export function BarList({ rows, format, color = "var(--series-1)", max: maxIn }: { rows: { label: ReactNode; value: number; sub?: ReactNode; key: string }[]; format: (n: number) => string; color?: string; max?: number }) {
  const max = maxIn ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="barlist">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="barlist-label"><span>{r.label}</span>{r.sub && <small>{r.sub}</small>}</div>
          <div className="barlist-track" aria-hidden="true"><span style={{ width: `${Math.max(r.value > 0 ? 1.5 : 0, (r.value / max) * 100)}%`, background: color }} /></div>
          <div className="barlist-value">{format(r.value)}</div>
        </li>
      ))}
    </ul>
  );
}

/** A single measure against a limit (budget, quota). Status words, never colour alone. */
export function Meter({ value, max, label, format }: { value: number; max: number; label: string; format: (n: number) => string }) {
  const ratio = max > 0 ? value / max : 0;
  const tone = ratio >= 1 ? "bad" : ratio >= 0.8 ? "warn" : "good";
  return (
    <div className={`meter ${tone}`}>
      <div className="meter-top"><span>{label}</span><span><b>{format(value)}</b> of {format(max)}</span></div>
      <div className="meter-track" role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label}><span style={{ width: `${Math.min(100, ratio * 100)}%` }} /></div>
      <div className="meter-status">{tone === "bad" ? "Limit reached" : tone === "warn" ? "Close to the limit" : `${Math.round(ratio * 100)}% used`}</div>
    </div>
  );
}
