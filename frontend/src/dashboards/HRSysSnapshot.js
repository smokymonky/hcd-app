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
// HRSysSnapshot — HR Systems on the SHARED snapshot template (#03)
// =============================================
// Wrapper over ./snapshotTrends (same pattern as TASnapshot). Contract
// unchanged — ModulePage renders <HRSysSnapshot config={{ ...config, __year,
// __month, __monthName }} values={snapValues} /> — so ModulePage is UNCHANGED.
// Resolves published values, fetches resolved monthly trends, and composes the
// shared panels with HR Systems' own field keys. Page header + period selector
// come from ModulePage.
//
// Dropped per approval: Incidents by Type, Highlight Overview,
// Back-Office-vs-Employee-Experience. No legacy file, no snapshotTrends change.
// =============================================

const FONT = "'Inter', -apple-system, BlinkMacSystemFont, sans-serif";

// Services-status tiles (key, label, gold?). Filtered to keys that exist.
const SERVICE_TILES = [
  ['completed', 'Completed', true],
  ['enhanced', 'Enhanced', true],
  ['digitalized', 'Digitalized', true],
  ['automated', 'Automated', true],
  ['uat', 'UAT', false],
  ['in_progress', 'In Progress', false],
];

export default function HRSysSnapshot({ config, values }) {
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

  const moduleCode = config.code || config.moduleCode || 'HR_SYS';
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

  const upTv = targetVal('uptime_pct');
  const slaTv = targetVal('sla_attainment_pct');

  // ---- KPI cards ----
  const kpis = [
    { label: 'Uptime', value: withPct(disp('uptime_pct')), sub: upTv != null ? `target ${upTv}%` : 'availability', series: trends.uptime_pct, kind: 'pt', dir: 'up', color: k.goldInk },
    { label: 'SLA Attainment', value: withPct(disp('sla_attainment_pct')), sub: slaTv != null ? `target ${slaTv}%` : 'service levels', series: trends.sla_attainment_pct, kind: 'pt', dir: 'up', color: k.goldInk },
    { label: 'Automation Rate', value: withPct(disp('automation_rate_pct')), sub: 'processes automated', series: trends.automation_rate_pct, kind: 'pt', dir: 'up', color: k.text },
    { label: 'System Incidents', value: disp('system_incidents'), sub: disp('avg_resolution') === '—' ? 'incidents this month' : `${disp('avg_resolution')} avg resolution`, series: trends.system_incidents, kind: 'count', dir: 'down', color: k.text },
  ];

  // ---- System health bars ----
  const resolvedN = num('resolved');
  const incN = num('system_incidents');
  const openN = num('open');
  const resRate = (resolvedN != null && incN) ? (resolvedN / incN * 100) : 0;
  const healthRows = [
    { label: 'Uptime', value: withPct(disp('uptime_pct')), width: num('uptime_pct') || 0, target: upTv },
    { label: 'SLA attainment', value: withPct(disp('sla_attainment_pct')), width: num('sla_attainment_pct') || 0, target: slaTv },
    { label: 'Automation rate', value: withPct(disp('automation_rate_pct')), width: num('automation_rate_pct') || 0 },
    { label: 'Incidents resolved', value: incN ? `${Math.round(resRate)}%` : disp('resolved'), width: resRate, note: (resolvedN != null && incN != null) ? `${fmtNum(resolvedN)} of ${fmtNum(incN)}${openN != null ? ` · ${fmtNum(openN)} open` : ''}` : undefined },
  ];

  // ---- New features by module (dynamic rows from the by_module section) ----
  const modRows = allFields
    .filter((f) => f.section === 'by_module' && f.source !== 'computed')
    .slice()
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((f) => ({ key: f.key, label: f.label }));

  // ---- MoM rows ----
  const momRows = [
    { label: 'System incidents', ...momPt(trends.system_incidents), kind: 'count', dir: 'down' },
    { label: 'Avg. resolution', ...momPt(trends.avg_resolution), kind: 'count', dir: 'down' },
    { label: 'New features', ...momPt(trends.new_features), kind: 'count', dir: 'neutral' },
    { label: 'SLA attainment', ...momPt(trends.sla_attainment_pct), kind: 'pt', dir: 'up', suffix: '%' },
    { label: 'Automation rate', ...momPt(trends.automation_rate_pct), kind: 'pt', dir: 'up', suffix: '%' },
    { label: 'Open incidents', ...momPt(trends.open), kind: 'count', dir: 'down' },
  ];

  // ---- Tiles ----
  const tiles = SERVICE_TILES
    .filter(([key]) => fieldByKey[key])
    .map(([key, label, gold]) => ({ label, value: disp(key), color: gold ? k.goldInk : k.text }));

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
            k={k} isMobile={isMobile} title="System incidents per month" year={year}
            series={trends.system_incidents} currentMonth={month}
            currentValue={num('system_incidents')} format={fmtNum}
          />

          <BarsPanel k={k} isMobile={isMobile} title="System health" sub="| = target" rows={healthRows} />

          <MonthlyHeatmap k={k} isMobile={isMobile} title="New features by module" rows={modRows} trends={trends} format={fmtNum} />

          <MoMTable k={k} isMobile={isMobile} title="Month over month" month={month} hasPrev rows={momRows} format={fmtNum} />

          {/* Tiles */}
          <div style={panelStyle(k, { padding: isMobile ? 16 : '22px 24px', gap: 14, marginBottom: 16 })}>
            <div style={{ fontSize: 15, fontWeight: 700, color: k.text }}>Services status</div>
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
