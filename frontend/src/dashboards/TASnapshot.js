import React, { useEffect, useMemo, useState } from 'react';
import { resolveComputedValues, formatValue, buildMonthOptions } from '../engine/computers';
import {
  MONTH_NAMES,
  getSnapshotTheme,
  fetchResolvedTrendSeries,
  Sparkline,
  TrendChart,
  MonthlyHeatmap,
  MoMTable,
  BarsPanel,
  panelStyle,
  seriesDelta,
  fmtDelta,
  deltaStyle,
  fmtNum,
} from './snapshotTrends';

// =============================================
// TASnapshot — Talent Acquisition on the SHARED snapshot template (#03)
// =============================================
// First thin wrapper over ./snapshotTrends. Same contract as before —
// ModulePage renders <TASnapshot config={{ ...config, __year, __month,
// __monthName }} values={snapValues} /> — so ModulePage is UNCHANGED. This
// resolves the published values (computed-of-computed), fetches resolved
// monthly trends for the viewed year, and composes the shared panels with TA's
// own field keys. The page header + period selector come from ModulePage.
//
// ROLLBACK: previous bespoke layout preserved verbatim in TASnapshot_legacy.js.
// =============================================

const FONT = "'Inter', -apple-system, BlinkMacSystemFont, sans-serif";

// Departments shown in the heatmap (the 6 the design shows), filtered to the
// keys that actually exist in the structure.
const DEPT_ROWS = [
  ['dept_retail_auto', 'Retail Auto'],
  ['dept_msme', 'MSME'],
  ['dept_customer_accounts', 'Customer Accounts'],
  ['dept_it', 'IT'],
  ['dept_risk_cs', 'Risk & CS'],
  ['dept_finance', 'Finance'],
];
// Hiring sources (label + field key).
const SOURCE_ROWS = [
  ['src_hrdf', 'HRDF'],
  ['src_linkedin_bayt', 'LinkedIn & Bayt'],
  ['src_referral', 'Referral'],
  ['src_internal_posts', 'Internal Posts'],
];

export default function TASnapshot({ config, values }) {
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const [theme] = useState(() => (typeof localStorage !== 'undefined' ? localStorage.getItem('hcd-theme') : null) || 'dark');
  const light = theme === 'light';
  const k = useMemo(() => getSnapshotTheme(light), [light]);

  // Flat active field list (all sections) → resolver + trend fetch + key lookups.
  const allFields = useMemo(() => {
    const out = [];
    for (const s of (config.sections || [])) {
      if (s.is_active === false) continue;
      for (const f of (s.fields || [])) {
        if (f.is_active !== false) out.push({ ...f, section: s.key });
      }
    }
    return out;
  }, [config]);

  const fieldByKey = useMemo(() => {
    const m = {};
    for (const f of allFields) m[f.key] = f;
    return m;
  }, [allFields]);

  const resolved = useMemo(
    () => resolveComputedValues(allFields, values, allFields),
    [allFields, values]
  );

  const moduleCode = config.code || config.moduleCode || 'TA';
  const year = config.__year;
  const month = Number(config.__month) || (new Date().getMonth() + 1);
  const monthName = (buildMonthOptions().find((m) => m.value === String(config.__month)) || {}).label
    || config.__monthName || MONTH_NAMES[month - 1] || '';

  // Resolved monthly series for ALL fields (manual + computed) for the year.
  const [trends, setTrends] = useState({});
  useEffect(() => {
    if (!year || allFields.length === 0) return undefined;
    let cancelled = false;
    fetchResolvedTrendSeries(moduleCode, allFields, year).then((m) => { if (!cancelled) setTrends(m); });
    return () => { cancelled = true; };
  }, [moduleCode, year, allFields]);

  // ---- value readers (from the resolved current-month map) ----
  function disp(key) {
    const f = fieldByKey[key];
    if (!f) return '—';
    const v = resolved[key];
    if (v === undefined || v === null || v === '') return '—';
    return formatValue(f, v);
  }
  function num(key) {
    const v = resolved[key];
    if (v === undefined || v === null || v === '') return null;
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }

  // ---- series helpers ----
  const at = (s, i) => (s && i >= 0 && Number.isFinite(s[i]) ? s[i] : null);
  const sumSeries = (a, b) => MONTH_NAMES.map((_, i) => {
    const x = at(a, i), y = at(b, i);
    return (x == null && y == null) ? null : ((x || 0) + (y || 0));
  });
  const interviewsSeries = useMemo(() => sumSeries(trends.ov_interviews_ho, trends.ov_interviews_op), [trends]);
  const interviewsNow = (num('ov_interviews_ho') || 0) + (num('ov_interviews_op') || 0);
  const momPt = (series) => ({ cur: at(series, month - 1), prev: at(series, month - 2) });
  const withPct = (s) => (s === '—' ? s : (/%\s*$/.test(s) ? s : `${s}%`));

  const hasData = allFields.length > 0 && Object.keys(resolved || {}).length > 0;

  // ---- KPI cards ----
  const kpis = [
    { label: 'Hired Percentage', value: withPct(disp('hired_pct')), sub: `${disp('total_hired_ytd')} hired of ${disp('total_vacant')} vacancies`, series: trends.hired_pct, kind: 'pt', dir: 'up', color: k.goldInk },
    { label: 'Total Hired (YTD)', value: disp('total_hired_ytd'), sub: `${disp('hired_in_month')} hired${monthName ? ` in ${monthName}` : ''}`, series: trends.total_hired_ytd, kind: 'count', dir: 'neutral', color: k.text },
    { label: 'Avg. Time to Fill', value: disp('avg_time_to_fill') === '—' ? '—' : `${disp('avg_time_to_fill')}d`, sub: `HO ${disp('ov_time_to_fill_ho')} · OP ${disp('ov_time_to_fill_op')}`, series: trends.avg_time_to_fill, kind: 'count', dir: 'down', color: k.text },
    { label: 'Interviews', value: fmtNum(interviewsNow), sub: `HO ${disp('ov_interviews_ho')} · OP ${disp('ov_interviews_op')}`, series: interviewsSeries, kind: 'count', dir: 'neutral', color: k.text },
  ];

  // ---- Hiring source bars ----
  const srcRows = SOURCE_ROWS.filter(([key]) => fieldByKey[key]).map(([key, label]) => ({ key, label, n: num(key) || 0 }));
  const srcMax = srcRows.reduce((m, r) => Math.max(m, r.n), 0) || 1;
  const srcTotal = srcRows.reduce((s, r) => s + r.n, 0);

  // ---- Department heatmap rows ----
  const deptRows = DEPT_ROWS.filter(([key]) => fieldByKey[key]).map(([key, label]) => ({ key, label }));

  // ---- MoM rows (current vs previous month from the resolved series) ----
  const momRows = [
    { label: 'Hired', ...momPt(trends.hired_in_month), kind: 'count', dir: 'neutral' },
    { label: 'Avg. time to fill', ...momPt(trends.avg_time_to_fill), kind: 'count', dir: 'down' },
    { label: 'Interviews', ...momPt(interviewsSeries), kind: 'count', dir: 'neutral' },
    { label: 'Open vacancies', ...momPt(trends.mtx_total_remaining), kind: 'count', dir: 'down' },
    { label: 'Internal movement', ...momPt(trends.internal_total), kind: 'count', dir: 'neutral' },
  ];

  // ---- Tiles ----
  const tiles = [
    { label: 'Vacant', value: disp('total_vacant'), color: k.goldInk },
    { label: 'Filled', value: disp('total_hired_ytd'), color: k.text },
    { label: 'Remaining', value: disp('mtx_total_remaining'), color: k.goldInk },
    { label: 'Trainees', value: disp('total_trainees'), color: k.text },
    { label: 'Trainees hired', value: disp('trainees_hired'), color: k.goldInk },
    { label: 'Female hired', value: withPct(disp('female_pct')), color: k.text },
  ];

  return (
    <div style={{ maxWidth: 1140, margin: '0 auto', padding: '4px 0 40px', fontFamily: FONT, color: k.text }}>
      {!hasData ? (
        <div style={panelStyle(k, { padding: '48px 24px', alignItems: 'center' })}>
          <div style={{ fontSize: 14, color: k.muted }}>No data to display for this period.</div>
        </div>
      ) : (
        <>
          {/* KPI cards */}
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, minmax(0, 1fr))', gap: isMobile ? 10 : 14, marginBottom: 16 }}>
            {kpis.map((c) => {
              const d = seriesDelta(c.series);
              const deltaStr = d == null ? null : fmtDelta(d, c.kind);
              const ds = d == null ? null : deltaStyle(k, d, c.dir);
              return (
                <div key={c.label} style={panelStyle(k, { padding: isMobile ? 14 : '18px 20px', gap: 10 })}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ fontSize: isMobile ? 9.5 : 10.5, fontWeight: 700, letterSpacing: '1.3px', textTransform: 'uppercase', color: k.muted }}>{c.label}</div>
                    {deltaStr && ds && (
                      <div style={{ padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', background: ds.bg, color: ds.color }}>{deltaStr}</div>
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

          <TrendChart
            k={k} isMobile={isMobile} title="Hired per month" year={year}
            series={trends.hired_in_month} currentMonth={month}
            currentValue={num('hired_in_month')} format={fmtNum}
          />

          <BarsPanel
            k={k} isMobile={isMobile} title="Hiring source" sub={`${fmtNum(srcTotal)} total`}
            rows={srcRows.map((r) => ({ label: r.label, value: disp(r.key), width: (r.n / srcMax) * 100 }))}
          />

          <MonthlyHeatmap k={k} isMobile={isMobile} title="Hired by department" rows={deptRows} trends={trends} format={fmtNum} />

          <MoMTable k={k} isMobile={isMobile} title="Month over month" month={month} hasPrev rows={momRows} format={fmtNum} />

          {/* Tiles */}
          <div style={panelStyle(k, { padding: isMobile ? 16 : '22px 24px', gap: 14, marginBottom: 16 })}>
            <div style={{ fontSize: 15, fontWeight: 700, color: k.text }}>Vacancies, training &amp; mobility</div>
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(3, minmax(0,1fr))' : 'repeat(6, minmax(0,1fr))', gap: isMobile ? 8 : 10 }}>
              {tiles.map((t) => (
                <div key={t.label} style={{ padding: isMobile ? '12px 6px' : 14, borderRadius: 12, background: k.inset, border: `1px solid ${k.border}`, display: 'flex', flexDirection: 'column', gap: 3, textAlign: 'center' }}>
                  <div style={{ fontSize: isMobile ? 20 : 24, fontWeight: 800, color: t.color, fontVariantNumeric: 'tabular-nums' }}>{t.value}</div>
                  <div style={{ fontSize: isMobile ? 9.5 : 10.5, fontWeight: 600, letterSpacing: '0.4px', textTransform: 'uppercase', color: k.muted }}>{t.label}</div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
