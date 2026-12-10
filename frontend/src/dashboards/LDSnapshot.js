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
// LDSnapshot — Learning & Development on the SHARED snapshot template (#03)
// =============================================
// Wrapper over ./snapshotTrends (same pattern as TA / HR Systems). Contract
// unchanged — ModulePage renders <LDSnapshot config={{ ...config, __year,
// __month, __monthName }} values={snapValues} /> — so ModulePage is UNCHANGED.
// Resolves published values, fetches resolved monthly trends, composes the
// shared panels with L&D's own field keys. Page header + period selector come
// from ModulePage. No snapshotTrends change; git is the rollback.
// =============================================

const FONT = "'Inter', -apple-system, BlinkMacSystemFont, sans-serif";

export default function LDSnapshot({ config, values }) {
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const [theme] = useState(() => (typeof localStorage !== 'undefined' ? localStorage.getItem('hcd-theme') : null) || 'dark');
  const light = theme === 'light';
  const k = useMemo(() => getSnapshotTheme(light), [light]);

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

  const moduleCode = config.code || config.moduleCode || 'L&D';
  const year = config.__year;
  const month = Number(config.__month) || (new Date().getMonth() + 1);
  const monthName = (buildMonthOptions().find((m) => m.value === String(config.__month)) || {}).label
    || config.__monthName || MONTH_NAMES[month - 1] || '';

  const [trends, setTrends] = useState({});
  useEffect(() => {
    if (!year || allFields.length === 0) return undefined;
    let cancelled = false;
    fetchResolvedTrendSeries(moduleCode, allFields, year).then((m) => { if (!cancelled) setTrends(m); });
    return () => { cancelled = true; };
  }, [moduleCode, year, allFields]);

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
  function targetVal(key) {
    const f = fieldByKey[key];
    const t = f && f.target;
    const v = t && (t.value !== undefined ? t.value : t.target_value);
    return Number.isFinite(Number(v)) ? Number(v) : null;
  }

  const at = (s, i) => (s && i >= 0 && Number.isFinite(s[i]) ? s[i] : null);
  const momPt = (series) => ({ cur: at(series, month - 1), prev: at(series, month - 2) });
  const withPct = (s) => (s === '—' ? s : (/%\s*$/.test(s) ? s : `${s}%`));

  const hasData = allFields.length > 0 && Object.keys(resolved || {}).length > 0;

  const tmdTv = targetVal('tmd');
  const taTv = targetVal('trained_associates');
  const satTv = targetVal('satisfaction_rate');

  // ---- KPI cards ----
  const kpis = [
    { label: 'TMD', value: disp('tmd'), sub: tmdTv != null ? `target ${tmdTv} man-days` : 'learning man-days', series: trends.tmd, kind: 'count', dir: 'up', color: k.goldInk },
    { label: 'Trained Associates', value: disp('trained_associates'), sub: taTv != null ? `target ${taTv}` : 'associates trained', series: trends.trained_associates, kind: 'count', dir: 'up', color: k.text },
    { label: 'Satisfaction', value: withPct(disp('satisfaction_rate')), sub: satTv != null ? `target ${satTv}%` : 'participant satisfaction', series: trends.satisfaction_rate, kind: 'pt', dir: 'up', color: k.goldInk },
    { label: 'Calendar Utilization', value: withPct(disp('utilization_pct')), sub: `${disp('seats_used')} / ${disp('seats_offered')} seats`, series: trends.utilization_pct, kind: 'pt', dir: 'up', color: k.text },
  ];

  // ---- Targets & compliance bars ----
  const barRows = [
    ['trained_pct', 'Trained %'],
    ['delivered_pct', 'Sessions delivered'],
    ['mandatory_courses_pct', 'Mandatory courses'],
    ['credit_advisor_cert_pct', 'SAMA Credit Advisor'],
  ].filter(([key]) => fieldByKey[key]).map(([key, label]) => ({
    label, value: withPct(disp(key)), width: num(key) || 0, target: targetVal(key),
  }));

  // ---- Learning opportunities by department (dynamic rows) ----
  const deptRows = allFields
    .filter((f) => f.section === 'learning_opportunities' && f.source !== 'computed')
    .slice()
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((f) => ({ key: f.key, label: f.label }));

  // ---- MoM rows ----
  const momRows = [
    { label: 'Man-days (TMD)', ...momPt(trends.tmd), kind: 'count', dir: 'up' },
    { label: 'Sessions delivered', ...momPt(trends.delivered), kind: 'count', dir: 'neutral' },
    { label: 'Seats used', ...momPt(trends.seats_used), kind: 'count', dir: 'neutral' },
    { label: 'Satisfaction', ...momPt(trends.satisfaction_rate), kind: 'pt', dir: 'up', suffix: '%' },
    { label: 'Trained associates', ...momPt(trends.trained_associates), kind: 'count', dir: 'up' },
  ];

  // ---- Tiles ----
  const tamheerTot = (num('tamheer_female') || 0) + (num('tamheer_male') || 0);
  const tiles = [
    { label: 'PIP', value: disp('pip'), color: k.goldInk, show: !!fieldByKey.pip },
    { label: 'Successors', value: disp('talent_pool_successors'), color: k.goldInk, show: !!fieldByKey.talent_pool_successors },
    { label: 'HIPO', value: disp('talent_pool_hipo'), color: k.goldInk, show: !!fieldByKey.talent_pool_hipo },
    { label: 'ADP', value: disp('talent_pool_adp'), color: k.goldInk, show: !!fieldByKey.talent_pool_adp },
    { label: 'Coop', value: disp('coop_trainees'), color: k.text, show: !!fieldByKey.coop_trainees },
    { label: 'Tamheer', value: fmtNum(tamheerTot), color: k.text, show: !!(fieldByKey.tamheer_female || fieldByKey.tamheer_male) },
  ].filter((t) => t.show);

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
            k={k} isMobile={isMobile} title="Learning man-days per month" year={year}
            series={trends.tmd} currentMonth={month}
            currentValue={num('tmd')} format={fmtNum}
          />

          <BarsPanel k={k} isMobile={isMobile} title="Targets & compliance" sub="| = target" rows={barRows} />

          <MonthlyHeatmap k={k} isMobile={isMobile} title="Learning opportunities by department" rows={deptRows} trends={trends} format={fmtNum} />

          <MoMTable k={k} isMobile={isMobile} title="Month over month" month={month} hasPrev rows={momRows} format={fmtNum} />

          {/* Tiles */}
          <div style={panelStyle(k, { padding: isMobile ? 16 : '22px 24px', gap: 14, marginBottom: 16 })}>
            <div style={{ fontSize: 15, fontWeight: 700, color: k.text }}>Talent management &amp; internships</div>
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
