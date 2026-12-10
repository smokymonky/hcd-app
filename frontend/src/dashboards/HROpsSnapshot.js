import React, { useEffect, useMemo, useState } from 'react';
import { FIELDS, formatNumber } from '../config/hrOpsFields';
import { resolveComputedValues } from '../engine/computers';
import { dashboardsAPI } from '../services/api';
import Dropdown from './Dropdown';
import {
  MONTH_NAMES,
  MONTH_ABBR,
  getSnapshotTheme,
  fetchResolvedTrendSeries,
  Sparkline,
  TrendChart,
  MonthlyHeatmap,
  MoMTable,
  panelStyle,
  seriesDelta,
  fmtDelta,
  num,
} from './snapshotTrends';

// =============================================
// HROpsSnapshot — standardized Trend-Analytics template (#02)
// =============================================
// The COMPONENT CONTRACT is unchanged — ModulePage still renders HR Ops
// standalone with the same props; this self-fetches published data and owns the
// Year/Month selector + published stamp + "not published" empty state.
//
// The reusable time-series panels (Sparkline, TrendChart, MonthlyHeatmap,
// MoMTable) + the trend fetch/assemble + theme tokens now live in the SHARED
// ./snapshotTrends module. HR Ops is its first consumer: it supplies its own
// field list + maps (FIELDS, HEATMAP_ROWS, MoM rows, tiles) and composes the
// shared panels. TA / L&D / HR Systems become thin wrappers that do the same
// with their own keys — no panel rebuild.
//
// ROLLBACK: the previous bespoke layout is preserved verbatim in
// HROpsSnapshot_legacy.js (unreferenced).
// =============================================

// Services shown in the heatmap (label + field key). These are manual (stored)
// fields; their monthly series come straight from getTrends.
const HEATMAP_ROWS = [
  { key: 'help_desk_request', label: 'Help Desk' },
  { key: 'letters', label: 'Letters' },
  { key: 'contract_renewal', label: 'Contract Renewal' },
  { key: 'iqama_renewal', label: 'Iqama Renewal' },
  { key: 'exit_re_entry', label: 'Exit / Re-Entry' },
  { key: 'family_visit', label: 'Family Visit Visa' },
];

export default function HROpsSnapshot({
  user,
  variant = 'full',
  urlYear = null,
  urlMonth = null,
  onPeriodChange,
}) {
  const [available, setAvailable] = useState({});
  const [selectedYear, setSelectedYear] = useState(urlYear);
  const [selectedMonth, setSelectedMonth] = useState(urlMonth);

  const [snapshot, setSnapshot] = useState(null);
  const [values, setValues] = useState({});
  const [prevValues, setPrevValues] = useState({});
  const [trends, setTrends] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [theme] = useState(() => (typeof localStorage !== 'undefined' ? localStorage.getItem('hcd-theme') : null) || 'dark');
  const light = theme === 'light';
  const k = useMemo(() => getSnapshotTheme(light), [light]);

  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // URL-driven period is source of truth when provided.
  useEffect(() => {
    if (urlYear !== null && urlMonth !== null) {
      setSelectedYear(urlYear);
      setSelectedMonth(urlMonth);
    }
  }, [urlYear, urlMonth]);

  // ---------- DISCOVER PUBLISHED PERIODS ----------
  useEffect(() => {
    let cancelled = false;
    dashboardsAPI.listSubmissions('HR_OPS', { status: 'published' })
      .then((rows) => {
        if (cancelled) return;
        const list = Array.isArray(rows) ? rows : [];
        const byYear = {};
        for (const r of list) {
          if (!byYear[r.year]) byYear[r.year] = [];
          byYear[r.year].push(r.month);
        }
        setAvailable(byYear);
        if (urlYear !== null && urlMonth !== null) return;
        const years = Object.keys(byYear).map(Number).sort((a, b) => b - a);
        if (years.length === 0) {
          setSelectedYear(null);
          setSelectedMonth(null);
          setLoading(false);
          return;
        }
        const y = years[0];
        const months = byYear[y].slice().sort((a, b) => b - a);
        setSelectedYear(y);
        setSelectedMonth(months[0]);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('[HROpsSnapshot] listSubmissions failed:', err);
        setError(err.message || 'Could not load published submissions.');
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [urlYear, urlMonth]);

  // ---------- LOAD SELECTED PUBLISHED MONTH ----------
  useEffect(() => {
    if (!selectedYear || !selectedMonth) return undefined;
    let cancelled = false;
    setLoading(true);
    setError(null);
    dashboardsAPI.getPublished('HR_OPS', selectedYear, selectedMonth)
      .then((data) => {
        if (cancelled) return;
        setSnapshot(data);
        // Resolve computed fields (total_handled_requests, *_pct, …) which are
        // never stored — otherwise they render blank.
        setValues(resolveComputedValues(FIELDS, valuesFromPublished(data), FIELDS));
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn('[HROpsSnapshot] getPublished:', err);
        if (err && /not found|no published/i.test(err.message || '')) {
          setSnapshot(null);
          setValues({});
        } else {
          setError(err.message || 'Could not load snapshot.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [selectedYear, selectedMonth]);

  // ---------- LOAD TRENDS (year) + PRIOR MONTH (MoM) ----------
  // Shared fetch helper; each trend call is non-fatal. Only for the selected period.
  useEffect(() => {
    if (!selectedYear || !selectedMonth) return undefined;
    let cancelled = false;

    // Resolved series for ALL fields (manual + computed) across the year — one
    // getTrends per manual field, then computed fields resolved per month.
    fetchResolvedTrendSeries('HR_OPS', FIELDS, selectedYear).then((m) => { if (!cancelled) setTrends(m); });

    const [py, pm] = selectedMonth <= 1 ? [selectedYear - 1, 12] : [selectedYear, selectedMonth - 1];
    dashboardsAPI.getPublished('HR_OPS', py, pm)
      .then((d) => { if (!cancelled) setPrevValues(resolveComputedValues(FIELDS, valuesFromPublished(d), FIELDS)); })
      .catch(() => { if (!cancelled) setPrevValues({}); });

    return () => { cancelled = true; };
  }, [selectedYear, selectedMonth]);

  // ---------- DROPDOWN OPTIONS (unchanged) ----------
  const yearOptions = useMemo(() => {
    const years = Object.keys(available).map(Number).sort((a, b) => b - a);
    if (years.length === 0) {
      return [{ value: String(new Date().getFullYear()), label: String(new Date().getFullYear()) }];
    }
    return years.map((y) => ({ value: String(y), label: String(y) }));
  }, [available]);

  const monthOptions = useMemo(() => {
    const publishedMonths = new Set((available[selectedYear] || []).map(Number));
    return MONTH_NAMES.map((label, idx) => {
      const month = idx + 1;
      const disabled = !publishedMonths.has(month);
      return { value: String(month), label, disabled, hint: disabled ? 'Not yet published' : undefined };
    });
  }, [available, selectedYear]);

  const periodLabel = selectedMonth && selectedYear
    ? `${MONTH_NAMES[selectedMonth - 1]} ${selectedYear}`
    : '—';

  const hasData = !loading && !error && snapshot && Object.keys(values).length > 0;

  // ---------- RENDER ----------
  return (
    <div style={{ ...S.canvas, ...(isMobile ? S.canvasMobile : {}) }}>
      {/* Year/Month selector + published stamp (contract preserved) */}
      <div style={{ ...S.selector(k), ...(isMobile ? S.selectorMobile : {}) }}>
        <span style={S.selectorLabel(k)}>VIEWING</span>
        {isMobile ? (
          <>
            <div style={S.dropdownFill}>
              <Dropdown label="Year" value={selectedYear ? String(selectedYear) : ''} options={yearOptions}
                onChange={(v) => { const nextY = Number(v); if (typeof onPeriodChange === 'function' && selectedMonth) onPeriodChange(nextY, selectedMonth); else setSelectedYear(nextY); }}
                width="100%" />
            </div>
            <div style={S.dropdownFill}>
              <Dropdown label="Month" value={selectedMonth ? String(selectedMonth) : ''} options={monthOptions}
                onChange={(v) => { const nextM = Number(v); if (typeof onPeriodChange === 'function' && selectedYear) onPeriodChange(selectedYear, nextM); else setSelectedMonth(nextM); }}
                width="100%" />
            </div>
          </>
        ) : (
          <>
            <Dropdown label="Year" value={selectedYear ? String(selectedYear) : ''} options={yearOptions}
              onChange={(v) => { const nextY = Number(v); if (typeof onPeriodChange === 'function' && selectedMonth) onPeriodChange(nextY, selectedMonth); else setSelectedYear(nextY); }}
              width={120} />
            <Dropdown label="Month" value={selectedMonth ? String(selectedMonth) : ''} options={monthOptions}
              onChange={(v) => { const nextM = Number(v); if (typeof onPeriodChange === 'function' && selectedYear) onPeriodChange(selectedYear, nextM); else setSelectedMonth(nextM); }}
              width={150} />
          </>
        )}
        {snapshot?.submission && (
          <span style={{ ...S.publishedStamp(k), ...(isMobile ? S.publishedStampMobile : {}) }}>
            <span style={S.publishedDot} />
            Published {snapshot.submission.updated_at
              ? new Date(snapshot.submission.updated_at).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
              : ''}
          </span>
        )}
      </div>

      {error && <div style={S.errorBanner}>{error}</div>}

      {!loading && !error && (!snapshot || Object.keys(values).length === 0) && (
        <div style={S.emptyState(k)}>
          <div style={S.emptyTitle(k)}>No published submission for {periodLabel}</div>
          <div style={S.emptySub(k)}>
            {Object.keys(available).length === 0
              ? 'No HR Operations submissions have been published yet. Once an admin publishes a submission, it will appear here.'
              : 'Try selecting a different month or year from the dropdowns above.'}
          </div>
        </div>
      )}

      {loading && (
        <div style={S.loading}>
          <div style={S.spinner} />
          <style>{`@keyframes hrSnapSpin { to { transform: rotate(360deg); } }`}</style>
        </div>
      )}

      {/* ===== TEMPLATE PANELS (shared helpers) ===== */}
      {hasData && (
        <>
          {renderKpis(k, values, trends, isMobile)}
          <TrendChart
            k={k} isMobile={isMobile} title="Service requests by month"
            year={selectedYear} series={trends.total_handled_requests}
            currentMonth={selectedMonth}
            currentValue={Number.isFinite((trends.total_handled_requests || [])[selectedMonth - 1]) ? trends.total_handled_requests[selectedMonth - 1] : num(values.total_handled_requests)}
            format={fmt}
          />
          <MonthlyHeatmap k={k} isMobile={isMobile} title="Services heatmap" rows={HEATMAP_ROWS} trends={trends} format={fmt} />
          <MoMTable
            k={k} isMobile={isMobile} title="Month over month" month={selectedMonth}
            hasPrev={prevValues && Object.keys(prevValues).length > 0}
            format={fmt}
            rows={momRows(values, prevValues)}
          />
          {renderTiles(k, values, isMobile)}
        </>
      )}
    </div>
  );
}

// =============================================
// HR-Ops-specific composition of the shared panels
// =============================================
function renderKpis(k, v, trends, isMobile) {
  const hcSeries = MONTH_ABBR.map((_, i) => {
    const e = trends.total_employees ? trends.total_employees[i] : null;
    const o = trends.outsource_count ? trends.outsource_count[i] : null;
    return (Number.isFinite(e) || Number.isFinite(o)) ? (num(e) + num(o)) : null;
  });
  const tv = targetVal('saudization_pct');
  const saudMet = tv != null && num(v.saudization_pct) >= tv;

  const cards = [
    { label: 'Total Headcount', value: fmt(num(v.total_employees) + num(v.outsource_count)), sub: `${fmt(v.total_employees)} emp + ${fmt(v.outsource_count)} outsource`, series: hcSeries, kind: 'count', goodUp: true, color: k.text },
    { label: 'Saudization', value: v.saudization_pct !== undefined && v.saudization_pct !== '' ? `${fmt(v.saudization_pct)}%` : '—', sub: tv != null ? `Target ${tv}%${saudMet ? ' · met' : ''}` : 'Nationalization rate', series: trends.saudization_pct, kind: 'pt', goodUp: true, color: k.goldInk },
    { label: 'Turnover', value: v.turnover_overall_pct !== undefined && v.turnover_overall_pct !== '' ? `${fmt(v.turnover_overall_pct)}%` : '—', sub: `HO ${v.turnover_ho_pct ? fmt(v.turnover_ho_pct) + '%' : '—'} · OP ${v.turnover_op_pct ? fmt(v.turnover_op_pct) + '%' : '—'}`, series: trends.turnover_overall_pct, kind: 'pt', goodUp: false, color: k.text },
    { label: 'Service Requests', value: fmt(v.total_handled_requests), sub: '17 categories', series: trends.total_handled_requests, kind: 'count', goodUp: true, color: k.text },
  ];

  return (
    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, minmax(0, 1fr))', gap: isMobile ? 10 : 14, marginBottom: 16 }}>
      {cards.map((c) => {
        const d = seriesDelta(c.series);
        const deltaStr = d == null ? null : fmtDelta(d, c.kind);
        const deltaGood = d == null ? true : (c.goodUp ? d >= 0 : d <= 0);
        return (
          <div key={c.label} style={panelStyle(k, { padding: isMobile ? 14 : '18px 20px', gap: 10 })}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ fontSize: isMobile ? 9.5 : 10.5, fontWeight: 700, letterSpacing: '1.3px', textTransform: 'uppercase', color: k.muted }}>{c.label}</div>
              {deltaStr && (
                <div style={{ padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700, background: deltaGood ? 'rgba(34,197,94,.14)' : 'rgba(239,68,68,.14)', color: deltaGood ? k.green : k.red }}>{deltaStr}</div>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                <div style={{ fontSize: isMobile ? 24 : 32, fontWeight: 800, letterSpacing: '-1px', lineHeight: 1, color: c.color, fontVariantNumeric: 'tabular-nums' }}>{c.value}</div>
                <div style={{ fontSize: 11.5, color: k.muted }}>{c.sub}</div>
              </div>
              {!isMobile && <Sparkline series={c.series} />}
            </div>
            {isMobile && <Sparkline series={c.series} stretch />}
          </div>
        );
      })}
    </div>
  );
}

function momRows(v, p) {
  return [
    { label: 'Total headcount', cur: num(v.total_employees) + num(v.outsource_count), prev: num(p.total_employees) + num(p.outsource_count), kind: 'count', goodUp: true },
    { label: 'Saudization', cur: num(v.saudization_pct), prev: num(p.saudization_pct), kind: 'pt', goodUp: true, suffix: '%' },
    { label: 'Turnover HO', cur: num(v.turnover_ho_pct), prev: num(p.turnover_ho_pct), kind: 'pt', goodUp: false, suffix: '%' },
    { label: 'Turnover OP', cur: num(v.turnover_op_pct), prev: num(p.turnover_op_pct), kind: 'pt', goodUp: false, suffix: '%' },
    { label: 'Service requests', cur: num(v.total_handled_requests), prev: num(p.total_handled_requests), kind: 'count', goodUp: true },
    { label: 'New profiles', cur: num(v.new_employee_profiles_ho) + num(v.new_employee_profiles_op), prev: num(p.new_employee_profiles_ho) + num(p.new_employee_profiles_op), kind: 'count', goodUp: true },
  ];
}

function renderTiles(k, v, isMobile) {
  const onKeys = ['new_employee_profiles', 'id_cards_printed', 'insurance_enrolled', 'gosi_qiwa_enrolled'];
  const offKeys = ['clearance', 'medical_removal', 'gosi_qiwa_removal', 'sponsorship_transfer'];
  const sumHoOp = (keys) => keys.reduce((a, key) => a + num(v[`${key}_ho`]) + num(v[`${key}_op`]), 0);
  const tiles = [
    { label: 'Onboarding', value: fmt(sumHoOp(onKeys)), color: k.goldInk },
    { label: 'Offboarding', value: fmt(sumHoOp(offKeys)), color: k.goldInk },
    { label: 'Employees', value: fmt(v.total_employees), color: k.text },
    { label: 'Outsource', value: fmt(v.outsource_count), color: k.text },
    { label: 'Female', value: v.female_pct !== undefined && v.female_pct !== '' ? `${fmt(v.female_pct)}%` : '—', color: k.text },
    { label: 'HO / OP', value: `${fmt(v.ho_count)} / ${fmt(v.op_count)}`, color: k.text },
  ];
  return (
    <div style={panelStyle(k, { padding: isMobile ? 16 : '22px 24px', gap: 14, marginBottom: 16 })}>
      <div style={{ fontSize: 15, fontWeight: 700, color: k.text }}>Workforce movement &amp; composition</div>
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(3, minmax(0,1fr))' : 'repeat(6, minmax(0,1fr))', gap: isMobile ? 8 : 10 }}>
        {tiles.map((t) => (
          <div key={t.label} style={{ padding: isMobile ? '12px 6px' : 14, borderRadius: 12, background: k.inset, border: `1px solid ${k.border}`, display: 'flex', flexDirection: 'column', gap: 3, textAlign: 'center' }}>
            <div style={{ fontSize: isMobile ? 20 : 24, fontWeight: 800, color: t.color, fontVariantNumeric: 'tabular-nums' }}>{t.value}</div>
            <div style={{ fontSize: isMobile ? 9.5 : 10.5, fontWeight: 600, letterSpacing: '0.4px', textTransform: 'uppercase', color: k.muted }}>{t.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// =============================================
// HR-Ops helpers (field config bound)
// =============================================
function valuesFromPublished(data) {
  const arr = data?.data || data?.values || [];
  const v = {};
  if (Array.isArray(arr)) {
    arr.forEach((row) => { if (row && row.field_key !== undefined) v[row.field_key] = row.value ?? ''; });
  } else if (arr && typeof arr === 'object') {
    Object.assign(v, arr);
  }
  return v;
}
function fmt(x) {
  if (x === null || x === undefined || x === '') return '—';
  const s = formatNumber(x);
  return (s === '' || s == null) ? '—' : s;
}
function targetVal(key) {
  const f = FIELDS.find((x) => x.key === key);
  const t = f && f.target;
  if (t == null) return null;
  if (typeof t === 'number') return t;
  if (typeof t === 'object') { const vv = t.value != null ? t.value : t.target; return Number.isFinite(Number(vv)) ? Number(vv) : null; }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

// =============================================
// Chrome styles (selector / states) — theme-aware via k
// =============================================
const S = {
  canvas: { position: 'relative', zIndex: 5, maxWidth: 1140, margin: '24px auto 0', padding: '0 48px', animation: 'hrFadeInUp 0.5s 0.05s ease both' },
  canvasMobile: { padding: '0 14px' },
  selector: (k) => ({
    background: k.glass, border: `1px solid ${k.glassBorder}`,
    backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
    position: 'relative', zIndex: 30,
    borderRadius: 16, padding: '16px 20px', marginBottom: 18,
    display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap',
  }),
  selectorMobile: { flexDirection: 'column', alignItems: 'stretch', gap: 10, padding: '14px 14px' },
  selectorLabel: (k) => ({ fontSize: 11, fontWeight: 700, color: k.muted, letterSpacing: '1.5px', textTransform: 'uppercase' }),
  dropdownFill: { display: 'grid', width: '100%' },
  publishedStamp: (k) => ({ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: k.muted, marginLeft: 'auto' }),
  publishedStampMobile: { marginLeft: 0 },
  publishedDot: { width: 6, height: 6, borderRadius: '50%', background: '#22c55e' },
  errorBanner: { padding: '14px 18px', marginBottom: 14, background: 'rgba(239,68,68,0.10)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 12, color: '#fca5a5', fontSize: 13 },
  emptyState: (k) => ({ padding: '60px 32px', textAlign: 'center', background: k.glass, border: `1px solid ${k.glassBorder}`, borderRadius: 16 }),
  emptyTitle: (k) => ({ fontSize: 18, fontWeight: 600, color: k.text, marginBottom: 8 }),
  emptySub: (k) => ({ fontSize: 13, color: k.muted, maxWidth: 500, margin: '0 auto', lineHeight: 1.6 }),
  loading: { minHeight: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  spinner: { width: 40, height: 40, border: '4px solid rgba(255,255,255,0.1)', borderTopColor: '#F3C036', borderRadius: '50%', animation: 'hrSnapSpin 0.8s linear infinite' },
};
