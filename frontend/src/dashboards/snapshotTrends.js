import React from 'react';
import { dashboardsAPI } from '../services/api';
import { resolveComputedValues } from '../engine/computers';

// =============================================
// snapshotTrends — shared, reusable time-series panels for module snapshots
// =============================================
// Built for HR Ops first (#02), then reused verbatim by TA / L&D / HR Systems:
// each module is a THIN wrapper that passes its own field-key maps. Nothing
// here is HR-Ops-specific — no imports from any module's field config.
//
// Exports:
//   constants  MONTH_NAMES, MONTH_ABBR
//   theme      getSnapshotTheme(light) → `k` token object (design doc palette)
//   data       fetchTrendSeries(moduleCode, fieldKeys, year) → Promise<{key:number[12]}>
//              (dashboardsAPI.getTrends per key, assembled to a 12-length series
//               with null gaps; EACH call is non-fatal — a failure/empty series
//               resolves to a flat all-null array, never a throw)
//   helpers    toSeries, emptySeries, num, fmtNum, seriesDelta, fmtDelta,
//              sparkPath, panelStyle
//   components Sparkline, TrendChart, MonthlyHeatmap, MoMTable
//
// (Planned: these move into the snapshot engine registry — hence self-contained.)
// =============================================

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
export const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------------------------------------------
// Theme tokens (verbatim from the design doc `k`)
// ---------------------------------------------
export function getSnapshotTheme(light) {
  return light ? {
    text: '#1a1028', muted: 'rgba(26,16,40,0.64)', faint: 'rgba(26,16,40,0.45)', label: 'rgba(26,16,40,0.8)',
    border: 'rgba(26,16,40,0.10)', input: 'rgba(255,255,255,0.8)', inset: 'rgba(255,255,255,0.55)', donutHole: '#ffffff',
    goldSoft: 'rgba(243,192,54,0.2)', goldInk: '#7a5a00', green: '#15803d', red: '#b91c1c',
    glass: 'rgba(255,255,255,0.55)', glassHover: 'rgba(255,255,255,0.75)', glassBorder: 'rgba(255,255,255,0.9)',
    glassShadow: '0 8px 32px rgba(26,16,40,.08), inset 0 1px 0 rgba(255,255,255,.9)',
    barIdle: 'rgba(26,16,40,.14)',
  } : {
    text: '#ffffff', muted: 'rgba(255,255,255,0.64)', faint: 'rgba(255,255,255,0.42)', label: 'rgba(255,255,255,0.8)',
    border: 'rgba(255,255,255,0.10)', input: 'rgba(255,255,255,0.06)', inset: 'rgba(0,0,0,0.18)', donutHole: '#2a1d3d',
    goldSoft: 'rgba(243,192,54,0.14)', goldInk: '#F3C036', green: '#86efac', red: '#f87171',
    glass: 'rgba(255,255,255,0.06)', glassHover: 'rgba(255,255,255,0.1)', glassBorder: 'rgba(255,255,255,0.14)',
    glassShadow: '0 8px 32px rgba(0,0,0,.25), inset 0 1px 0 rgba(255,255,255,.08)',
    barIdle: 'rgba(255,255,255,.16)',
  };
}

// ---------------------------------------------
// Data: fetch + assemble monthly series (non-fatal per key)
// ---------------------------------------------
export function fetchTrendSeries(moduleCode, fieldKeys, year) {
  const keys = Array.isArray(fieldKeys) ? fieldKeys : [];
  return Promise.all(keys.map((fk) =>
    dashboardsAPI.getTrends(moduleCode, fk, year)
      .then((rows) => [fk, toSeries(rows)])
      .catch((err) => { console.warn(`[snapshotTrends] ${moduleCode}/${fk}:`, err && err.message); return [fk, emptySeries()]; })
  )).then((pairs) => {
    const m = {};
    pairs.forEach(([fk, s]) => { m[fk] = s; });
    return m;
  });
}

// Like fetchTrendSeries, but ALSO resolves computed fields per month.
// getTrends only returns STORED (manual) fields, so a computed field's monthly
// series (e.g. total_handled_requests, *_pct) would be empty. This fetches the
// manual series for every manual field in `fields`, rebuilds a per-month values
// object, runs resolveComputedValues(fields, monthValues, fields) for each of
// the 12 months, and returns { fieldKey: number[12] } for ALL fields — manual
// AND computed. `fields` is the module's flat field list (e.g. HR Ops FIELDS);
// nothing here is module-specific, so TA / L&D / HR-Sys reuse it with their own.
// Each underlying getTrends call is non-fatal (empty series on failure).
export function fetchResolvedTrendSeries(moduleCode, fields, year) {
  const list = (Array.isArray(fields) ? fields : []).filter((f) => f && f.key);
  const manual = list.filter((f) => f.source !== 'computed');
  return fetchTrendSeries(moduleCode, manual.map((f) => f.key), year).then((manualSeries) => {
    const out = {};
    list.forEach((f) => { out[f.key] = emptySeries(); });
    for (let mi = 0; mi < 12; mi++) {
      // Seed this month's values from the manual series (finite points only).
      const monthVals = {};
      let anyManual = false;
      manual.forEach((f) => {
        const v = manualSeries[f.key] ? manualSeries[f.key][mi] : null;
        if (Number.isFinite(v)) { monthVals[f.key] = v; anyManual = true; }
      });
      // Resolve computed-of-computed + cross-section sums for the month.
      const resolved = anyManual ? resolveComputedValues(list, monthVals, list) : monthVals;
      list.forEach((f) => {
        const rv = resolved[f.key];
        const n = Number(rv);
        out[f.key][mi] = (rv !== undefined && rv !== null && rv !== '' && Number.isFinite(n)) ? n : null;
      });
    }
    return out;
  });
}

// getTrends rows = [{month, value}] → number[12] with null gaps.
export function toSeries(rows) {
  const s = emptySeries();
  (Array.isArray(rows) ? rows : []).forEach((r) => {
    const mo = Number(r.month);
    if (mo >= 1 && mo <= 12) { const n = parseFloat(r.value); s[mo - 1] = Number.isFinite(n) ? n : null; }
  });
  return s;
}
export function emptySeries() { return [null, null, null, null, null, null, null, null, null, null, null, null]; }

export function num(x) {
  const n = parseFloat(x);
  return Number.isFinite(n) ? n : 0;
}

// Generic comma formatter → '—' for blank/invalid. Modules may pass their own
// `format` to the components for exact parity with their field config.
export function fmtNum(x) {
  if (x === null || x === undefined || x === '') return '—';
  const n = Number(x);
  if (!Number.isFinite(n)) return String(x);
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

// last finite point minus previous finite point (null if < 2 points).
export function seriesDelta(series) {
  if (!Array.isArray(series)) return null;
  const idx = [];
  series.forEach((v, i) => { if (Number.isFinite(v)) idx.push(i); });
  if (idx.length < 2) return null;
  return series[idx[idx.length - 1]] - series[idx[idx.length - 2]];
}

// kind: 'pt' (percentage points, 1 dp) | 'count' (rounded integer)
export function fmtDelta(d, kind) {
  const sign = d >= 0 ? '+' : '';
  if (kind === 'pt') return `${sign}${d.toFixed(1)}pt`;
  return `${sign}${Math.round(d)}`;
}

// Delta color/chip by DIRECTION semantics (shared so #03 modules reuse it):
//   'neutral' (or a 0 delta) → grey, no good/bad implication
//   'up'   → rising is good  → green when d > 0, red otherwise
//   'down' → falling is good → green when d < 0, red otherwise
export function deltaStyle(k, d, dir) {
  if (dir === 'neutral' || d === 0) return { color: k.muted, bg: 'transparent' };
  const good = dir === 'down' ? d < 0 : d > 0;
  return good
    ? { color: k.green, bg: 'rgba(34,197,94,.14)' }
    : { color: k.red, bg: 'rgba(239,68,68,.14)' };
}

// Sparkline path (line + filled area) from a numeric series (null gaps ok).
export function sparkPath(series, w = 110, h = 40, pad = 4) {
  const vals = (Array.isArray(series) ? series : []).filter((v) => Number.isFinite(v));
  if (vals.length < 2) {
    const y = (h / 2).toFixed(1);
    return { line: `M0,${y} L${w},${y}`, area: `M0,${y} L${w},${y} L${w},${h} L0,${h} Z` };
  }
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = (max - min) || 1;
  const pts = vals.map((v, i) => {
    const x = (i / (vals.length - 1)) * w;
    const y = h - pad - ((v - min) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = 'M' + pts.join(' L');
  return { line, area: `${line} L${w},${h} L0,${h} Z` };
}

// Shared glass panel style.
export function panelStyle(k, extra = {}) {
  return {
    position: 'relative',
    background: k.glass, border: `1px solid ${k.glassBorder}`,
    backdropFilter: 'blur(18px) saturate(140%)', WebkitBackdropFilter: 'blur(18px) saturate(140%)',
    boxShadow: k.glassShadow, borderRadius: 18,
    display: 'flex', flexDirection: 'column',
    ...extra,
  };
}

// =============================================
// Components
// =============================================

// Sparkline — tiny area+line chart for KPI cards.
export function Sparkline({ series, width = 110, height = 40, color = '#F3C036', fill = 'rgba(243,192,54,.15)', stretch = false }) {
  const sp = sparkPath(series || [], 110, 40, 4);
  return (
    <svg
      width={stretch ? '100%' : width}
      height={stretch ? 28 : height}
      viewBox="0 0 110 40"
      preserveAspectRatio={stretch ? 'none' : 'xMidYMid meet'}
      style={{ flexShrink: 0 }}
    >
      <path d={sp.area} fill={fill} />
      <path d={sp.line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// TrendChart — monthly bars + avg line + highlighted current month.
// Props: k, isMobile, title, year, series (number[12]), currentMonth (1-12),
//        currentValue (number), format (fn).
export function TrendChart({ k, isMobile, title, year, series, currentMonth, currentValue, format = fmtNum }) {
  const s = Array.isArray(series) ? series : emptySeries();
  const present = [];
  s.forEach((val, i) => { if (Number.isFinite(val)) present.push({ i, v: val }); });
  const vals = present.map((p) => p.v);
  const avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
  const cur = Number.isFinite(currentValue) ? currentValue : (vals.length ? vals[vals.length - 1] : 0);
  const max = vals.length ? Math.max(...vals) : 1;
  const min = vals.length ? Math.min(...vals) : 0;
  const base = Math.max(0, min - (max - min) * 0.15 - 1);
  const top = max + (max - min) * 0.05 + 1;
  const span = (top - base) || 1;
  const pos = (val) => `${(((val - base) / span) * 100).toFixed(1)}%`;
  const rangeLabel = present.length
    ? `${MONTH_ABBR[present[0].i]} – ${MONTH_ABBR[present[present.length - 1].i]} ${year}`
    : String(year);

  return (
    <div style={panelStyle(k, { padding: isMobile ? 16 : '22px 24px', gap: 14, marginBottom: 16 })}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: k.text }}>{title}</div>
        <div style={{ fontSize: 11.5, color: k.muted }}>{rangeLabel}</div>
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
        <span style={{ fontSize: isMobile ? 26 : 30, fontWeight: 800, color: k.goldInk }}>{format(cur)}</span>
        <span style={{ fontSize: 12, color: k.muted }}>in {MONTH_NAMES[currentMonth - 1]} · monthly avg {format(avg)}</span>
      </div>
      <div style={{ position: 'relative', height: isMobile ? 170 : 240, display: 'flex', alignItems: 'flex-end', gap: isMobile ? 5 : 14, borderBottom: `1px solid ${k.border}` }}>
        {vals.length > 0 && (
          <>
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: pos(avg), borderTop: `1.5px dashed ${k.faint}` }} />
            <div style={{ position: 'absolute', left: 0, bottom: pos(avg), transform: 'translateY(50%)', zIndex: 1, fontSize: isMobile ? 9.5 : 10.5, fontWeight: 600, color: k.text, background: k.donutHole, border: `1px solid ${k.border}`, padding: '2px 7px', borderRadius: 8 }}>avg {format(avg)}</div>
          </>
        )}
        {present.map((p) => (
          <div key={p.i} style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 4 }}>
            {!isMobile && <span style={{ fontSize: 10.5, fontWeight: 700, color: p.i === currentMonth - 1 ? k.goldInk : k.muted }}>{format(p.v)}</span>}
            <div title={`${MONTH_NAMES[p.i]}: ${format(p.v)}`} style={{ width: '100%', height: pos(p.v), borderRadius: '6px 6px 2px 2px', background: p.i === currentMonth - 1 ? '#F3C036' : k.barIdle, transition: 'background .2s ease' }} />
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: isMobile ? 5 : 14 }}>
        {present.map((p) => (
          <span key={p.i} style={{ flex: 1, textAlign: 'center', fontSize: isMobile ? 9 : 10.5, color: k.faint }}>{MONTH_ABBR[p.i]}</span>
        ))}
      </div>
    </div>
  );
}

// MonthlyHeatmap — category (row) × month (column) intensity grid + totals.
// Props: k, isMobile, title, rows ([{key,label}]), trends ({key:number[12]}),
//        format (fn).
export function MonthlyHeatmap({ k, isMobile, title, rows = [], trends = {}, format = fmtNum }) {
  const presentSet = new Set();
  rows.forEach((r) => (trends[r.key] || []).forEach((val, i) => { if (Number.isFinite(val)) presentSet.add(i); }));
  let cols = Array.from(presentSet).sort((a, b) => a - b);
  if (isMobile && cols.length > 6) cols = cols.slice(-6);
  if (cols.length === 0) return null;

  let maxCell = 1;
  rows.forEach((r) => cols.forEach((ci) => { const val = (trends[r.key] || [])[ci]; if (Number.isFinite(val)) maxCell = Math.max(maxCell, val); }));

  const grid = rows.map((r) => {
    const cells = cols.map((ci) => { const val = (trends[r.key] || [])[ci]; return Number.isFinite(val) ? val : null; });
    const total = cells.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    return { label: r.label, cells, total };
  });
  const colTotals = cols.map((_, ci) => grid.reduce((a, row) => a + (Number.isFinite(row.cells[ci]) ? row.cells[ci] : 0), 0));
  const grand = colTotals.reduce((a, b) => a + b, 0);

  const cellBg = (val) => val == null ? k.inset : `rgba(243,192,54,${(0.1 + Math.min(1, val / maxCell) * 0.83).toFixed(2)})`;
  const cellColor = (val) => (val != null && val / maxCell > 0.55) ? '#1a1028' : k.text;
  const labelCol = isMobile ? 76 : 140;
  const totalCol = isMobile ? 40 : 54;

  return (
    <div style={panelStyle(k, { padding: isMobile ? 16 : '22px 24px', gap: 14, marginBottom: 16 })}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: k.text }}>{title}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, color: k.muted }}>
          <span>Low</span>
          <div style={{ display: 'flex', gap: 2 }}>
            {[0.12, 0.35, 0.6, 0.93].map((a) => <span key={a} style={{ width: 16, height: 10, borderRadius: 3, background: `rgba(243,192,54,${a})` }} />)}
          </div>
          <span>High</span>
        </div>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <div style={{ display: 'grid', gridTemplateColumns: `${labelCol}px repeat(${cols.length}, minmax(${isMobile ? 34 : 40}px, 1fr)) ${totalCol}px`, gap: 4, fontSize: isMobile ? 10 : 11, minWidth: isMobile ? 'max-content' : undefined }}>
          <div />
          {cols.map((ci) => <div key={ci} style={{ textAlign: 'center', color: k.faint }}>{MONTH_ABBR[ci]}</div>)}
          <div style={{ textAlign: 'center', fontWeight: 700, color: k.goldInk }}>Total</div>
          {grid.map((row) => (
            <React.Fragment key={row.label}>
              <div style={{ color: k.muted, display: 'flex', alignItems: 'center', lineHeight: 1.2 }}>{row.label}</div>
              {row.cells.map((val, ci) => (
                <div key={ci} style={{ height: isMobile ? 30 : 28, borderRadius: 6, background: cellBg(val), display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, color: cellColor(val) }}>{val == null ? '' : format(val)}</div>
              ))}
              <div style={{ height: isMobile ? 30 : 28, borderRadius: 6, border: `1px solid ${k.border}`, background: k.inset, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 12, color: k.text }}>{format(row.total)}</div>
            </React.Fragment>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', fontWeight: 700, marginTop: 6, color: k.text }}>Total</div>
          {colTotals.map((ct, ci) => (
            <div key={ci} style={{ height: 28, marginTop: 6, borderRadius: 6, border: `1px solid ${k.border}`, background: k.inset, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, color: k.text }}>{format(ct)}</div>
          ))}
          <div style={{ height: 28, marginTop: 6, borderRadius: 6, background: '#F3C036', color: '#1a1028', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 12.5 }}>{format(grand)}</div>
        </div>
      </div>
    </div>
  );
}

// MoMTable — month-over-month rows with colored deltas.
// Props: k, isMobile, title, month (1-12), hasPrev (bool), format (fn),
//        rows ([{label, cur, prev, kind:'pt'|'count', dir:'up'|'down'|'neutral', suffix?}]).
export function MoMTable({ k, isMobile, title, month, rows = [], hasPrev = true, format = fmtNum }) {
  const prevMonthName = MONTH_NAMES[((month - 2) + 12) % 12];
  return (
    <div style={panelStyle(k, { padding: isMobile ? 16 : '22px 24px', gap: 0, marginBottom: 16 })}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingBottom: 8 }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: k.text }}>{title}</div>
        <div style={{ fontSize: 11.5, color: k.muted }}>{MONTH_ABBR[month - 1]} vs {MONTH_ABBR[((month - 2) + 12) % 12]}</div>
      </div>
      {rows.map((r) => {
        // Tolerate a null/undefined prev (or cur) per row — e.g. when a monthly
        // series has no prior point — showing '—' instead of a bogus delta.
        const hasD = hasPrev
          && r.cur !== null && r.cur !== undefined
          && r.prev !== null && r.prev !== undefined
          && Number.isFinite(Number(r.cur)) && Number.isFinite(Number(r.prev));
        const d = hasD ? Number(r.cur) - Number(r.prev) : 0;
        const show = hasD;
        const ds = deltaStyle(k, d, r.dir);
        const curStr = (r.cur === null || r.cur === undefined)
          ? '—'
          : (r.suffix === '%' ? `${format(r.cur)}%` : format(r.cur));
        return (
          <div key={r.label} style={{ display: 'grid', gridTemplateColumns: `minmax(0,1fr) ${isMobile ? 64 : 70}px ${isMobile ? 64 : 70}px`, alignItems: 'center', padding: '11px 0', borderBottom: `1px solid ${k.border}`, fontSize: 13 }}>
            <span style={{ color: k.muted }}>{r.label}</span>
            <span style={{ textAlign: 'right', fontWeight: 700, color: k.text }}>{curStr}</span>
            <span style={{ textAlign: 'right', fontWeight: 700, color: show ? ds.color : k.faint }}>{show ? fmtDelta(d, r.kind) : '—'}</span>
          </div>
        );
      })}
      {!hasPrev && <div style={{ fontSize: 11, color: k.faint, paddingTop: 8 }}>No {prevMonthName} data published — deltas unavailable.</div>}
    </div>
  );
}

// BarsPanel — horizontal ranked bars with an optional target marker + note.
// Props: k, isMobile, title, sub, format (fn),
//        rows ([{ label, value, width (0-100), target? (0-100), note? }]).
// Shared across TA (Hiring source), L&D (Targets & compliance), HR-Sys (System
// health). `value` is already display-ready (string/number); `width`/`target`
// are 0–100 percentages.
export function BarsPanel({ k, isMobile, title, sub, rows = [], format = fmtNum }) {
  const clampPct = (x) => Math.max(0, Math.min(100, Number(x) || 0));
  return (
    <div style={panelStyle(k, { padding: isMobile ? 16 : '22px 24px', gap: 14, marginBottom: 16 })}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: k.text }}>{title}</div>
        {sub ? <div style={{ fontSize: 11.5, color: k.muted }}>{sub}</div> : null}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {rows.map((b) => (
          <div key={b.label} style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, fontSize: 13 }}>
              <span style={{ color: k.muted }}>{b.label}</span>
              <span style={{ fontWeight: 800, fontSize: 15, color: k.text }}>{typeof b.value === 'number' ? format(b.value) : b.value}</span>
            </div>
            <div style={{ position: 'relative', height: 10, borderRadius: 5, background: k.border }}>
              <div style={{ height: '100%', width: `${clampPct(b.width)}%`, borderRadius: 5, background: 'linear-gradient(90deg,#F3C036,#f7d572)' }} />
              {b.target !== undefined && b.target !== null && b.target !== '' && (
                <div style={{ position: 'absolute', top: -3, bottom: -3, left: `${clampPct(b.target)}%`, width: 2, borderRadius: 1, background: k.text }} />
              )}
            </div>
            {b.note ? <div style={{ fontSize: 11, color: k.faint }}>{b.note}</div> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
