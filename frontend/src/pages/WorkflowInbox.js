import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { workflowAPI } from '../services/api';

// =============================================
// WorkflowInbox — "My Inbox" + Audit Trail — design 11b (master-detail), dark.
// =============================================
// #08 restyle: single list → master-detail split (list rail + detail pane).
// VIEW-LAYER ONLY. Every API call, field name, and the required-reason rule are
// preserved from Round 2b:
//   - workflowAPI.getMyInbox()                       (rows + per-row allowedActions)
//   - workflowAPI.transition(target_type,id,to,reason)
//   - workflowAPI.getHistory(target_type,id)         (audit trail + stepper dates)
// Action buttons are rendered ONLY from row.allowedActions (server-computed),
// never hardcoded. Reject still requires a reason before transition — moved from
// window.prompt() to the design's inline reason box, validation kept.
// Honest-build notes (per the task guards):
//   - The "at a glance" KPI card is OMITTED: the submission under review is not
//     published and neither my-inbox nor history exposes field values, so there
//     is no real source — we do not invent numbers.
//   - Stepper dates are derived from the audit-trail history (to_state → created_at),
//     not invented.
//   - The audit trail shows no actor name because GET /history returns action_by
//     (an id), not a joined name; we render names/initials only if present.
//   - The optional note is wired to transition()'s reason arg, which the backend
//     persists for any transition, so it is a live input (shows in the trail).
// Dark-first only; the light variant is deferred.
// =============================================

const MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const STATUS_LABEL = {
  draft: 'Draft', submitted: 'Submitted', head_reviewed: 'Head Reviewed',
  director_reviewed: 'Director Reviewed', approved: 'Approved', rejected: 'Rejected', published: 'Published',
};
// to_state → action button label.
const ACTION_LABEL = {
  head_reviewed: 'Mark Head-Reviewed',
  director_reviewed: 'Mark Director-Reviewed',
  approved: 'Approve',
  published: 'Publish',
  rejected: 'Reject',
  draft: 'Resume editing',
  submitted: 'Submit',
};
// to_states that need a reason (rejection).
const REASON_REQUIRED = new Set(['rejected']);

// Ordered workflow stages (keys unchanged) — drives the stepper and the list dots.
const STAGES = ['draft', 'submitted', 'head_reviewed', 'director_reviewed', 'approved', 'published'];

// Per-module glyphs (match the design). Falls back to a generic document icon.
const MODULE_ICON = {
  HR_OPS: 'M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4',
  TA: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z',
  LD: 'M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253',
  HR_SYS: 'M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z',
};
const GENERIC_ICON = 'M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z';
const iconFor = (code) => MODULE_ICON[code] || GENERIC_ICON;

function timeAgo(ts) {
  if (!ts) return '';
  const then = new Date(ts).getTime();
  if (!Number.isFinite(then)) return '';
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}
const fmtDate = (ts) => { if (!ts) return ''; const d = new Date(ts); return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : ''; };
const fmtDateTime = (ts) => { if (!ts) return ''; const d = new Date(ts); return Number.isFinite(d.getTime()) ? d.toLocaleString() : ''; };
const initials = (name) => String(name || '').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const periodOf = (row) => `${MONTHS[row.month] || row.month} ${row.year}`;

export default function WorkflowInbox({ user, onLogout }) {
  const navigate = useNavigate();
  const isAdmin = user && String(user.role || '').toLowerCase() === 'admin';

  const [rows, setRows] = useState(null);     // null = loading
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [history, setHistory] = useState({});      // id → { loading, rows, error }
  const [selectedId, setSelectedId] = useState(null);
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' && window.innerWidth <= 820);
  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('All');
  const [note, setNote] = useState('');            // optional note for non-reject actions
  const [rejectReason, setRejectReason] = useState(''); // required reason for reject

  useEffect(() => {
    const h = () => setIsMobile(window.innerWidth <= 820);
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, []);

  const load = useCallback(() => {
    setError(null);
    return workflowAPI.getMyInbox()
      .then((data) => setRows(Array.isArray(data) ? data : []))
      .catch((e) => { setError(e.message || 'Could not load your inbox.'); setRows([]); });
  }, []);
  useEffect(() => { load(); }, [load]);

  function loadHistory(row) {
    setHistory((h) => ({ ...h, [row.id]: { loading: true, rows: [], error: null } }));
    workflowAPI.getHistory(row.target_type, row.id)
      .then((data) => setHistory((h) => ({ ...h, [row.id]: { loading: false, rows: Array.isArray(data) ? data : (data.rows || []), error: null } })))
      .catch((e) => setHistory((h) => ({ ...h, [row.id]: { loading: false, rows: [], error: e.message || 'Could not load history.' } })));
  }

  // Desktop: auto-select the first row so the detail pane is populated.
  useEffect(() => {
    if (isMobile) return;
    if (!Array.isArray(rows) || rows.length === 0) return;
    setSelectedId((prev) => (prev != null && rows.some((r) => r.id === prev)) ? prev : rows[0].id);
  }, [rows, isMobile]);

  // Load the selected row's history (trail + stepper dates) when selection changes.
  useEffect(() => {
    if (selectedId == null || !Array.isArray(rows)) return;
    const row = rows.find((r) => r.id === selectedId);
    if (row && history[selectedId] === undefined) loadHistory(row);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, rows]);

  function openRow(row) {
    setSelectedId(row.id);
    setNote(''); setRejectReason(''); setError(null);
  }

  async function act(row, toState, reasonText) {
    const reason = (reasonText && reasonText.trim()) ? reasonText.trim() : null;
    if (REASON_REQUIRED.has(toState) && !reason) { setError('A reason is required to reject.'); return; }
    setBusyId(row.id); setError(null);
    try {
      await workflowAPI.transition(row.target_type, row.id, toState, reason || undefined);
      setNote(''); setRejectReason('');
      if (history[row.id]) loadHistory(row);  // refresh open trail
      await load();
    } catch (e) {
      setError(e.message || 'Action failed.');
    } finally { setBusyId(null); }
  }

  // ---- derived view data (all client-side over the fetched rows) ----
  const allRows = Array.isArray(rows) ? rows : [];
  const moduleNames = Array.from(new Set(allRows.map((r) => r.module_name || r.module_code))).filter(Boolean);
  const matches = (r) => {
    if (moduleFilter !== 'All' && (r.module_name || r.module_code) !== moduleFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const hay = `${r.module_name || ''} ${r.module_code || ''} ${r.owner_name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };
  const filtered = allRows.filter(matches);
  const needs = filtered.filter((r) => r.status !== 'rejected');
  const returned = filtered.filter((r) => r.status === 'rejected');
  const selectedRow = allRows.find((r) => r.id === selectedId) || null;

  const dotsFor = (status) => {
    const idx = STAGES.indexOf(status);
    return STAGES.map((_s, i) => status === 'rejected' ? (i < 2 ? '#ef4444' : k.border) : (i <= idx ? '#F3C036' : k.border));
  };

  // ------------------------------------------------------------------ render
  const groupsEmpty = rows !== null && filtered.length === 0;

  const Rail = (
    <div style={{ ...S.rail, ...(isMobile ? S.railMobile : {}) }}>
      <div style={S.railHead}>
        <div style={S.crumbs}>
          <span style={S.crumbLink} onClick={() => navigate('/hub')}>← Hub</span>
          <span style={S.crumbSep}>/</span>
          <b style={{ color: k.text }}>My Inbox</b>
        </div>
        <div style={S.railTitleRow}>
          <div style={S.titleWrap}>
            <span style={S.title}>My Inbox</span>
            <span style={S.countPill}>{allRows.length}</span>
          </div>
          {isAdmin && (
            <span style={S.allPending} onClick={() => navigate('/admin?tab=approvals')}>All pending →</span>
          )}
        </div>
        <div style={S.searchBox}>
          <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" /></svg>
          <input style={S.searchInput} placeholder="Search module or owner" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {moduleNames.length > 1 && (
          <div style={S.filters}>
            {['All', ...moduleNames].map((m) => {
              const on = moduleFilter === m;
              return (
                <span key={m} style={{ ...S.filterChip, ...(on ? S.filterChipOn : {}) }} onClick={() => setModuleFilter(m)}>{m}</span>
              );
            })}
          </div>
        )}
      </div>

      <div style={S.railList}>
        {rows === null ? (
          <div style={S.spinner} />
        ) : groupsEmpty ? (
          <div style={S.empty}>Nothing awaiting you right now.</div>
        ) : (
          [['Needs your action', needs, k.goldInk], ['Returned to you', returned, k.red]].map(([label, items, color]) => (
            items.length === 0 ? null : (
              <div key={label}>
                <div style={{ ...S.groupLabel, color }}>{label} · {items.length}</div>
                {items.map((r) => {
                  const on = r.id === selectedId;
                  return (
                    <div key={r.id} style={{ ...S.listCard, ...(on ? S.listCardOn : {}) }} onClick={() => openRow(r)}>
                      <div style={S.listIcon}>
                        <svg width="17" height="17" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d={iconFor(r.module_code)} /></svg>
                      </div>
                      <div style={S.listBody}>
                        <div style={S.listTop}>
                          <span style={S.listModule}>{r.module_name || r.module_code}</span>
                          <span style={S.listAgo}>{timeAgo(r.updated_at)}</span>
                        </div>
                        <div style={S.listMid}>
                          <span style={S.listPeriod}>{periodOf(r)}</span>
                          <span style={{ ...S.statusChip, ...(r.status === 'rejected' ? S.statusChipRed : {}) }}>
                            <span style={{ ...S.statusDot, background: r.status === 'rejected' ? '#ef4444' : '#F3C036' }} />
                            {STATUS_LABEL[r.status] || r.status}
                          </span>
                        </div>
                        <div style={S.dotRow}>
                          {dotsFor(r.status).map((c, i) => <span key={i} style={{ ...S.progDot, background: c }} />)}
                        </div>
                      </div>
                      {isMobile && <span style={S.chevron}>›</span>}
                    </div>
                  );
                })}
              </div>
            )
          ))
        )}
      </div>
    </div>
  );

  const Detail = selectedRow ? (() => {
    const hist = history[selectedRow.id];
    const evs = (hist && hist.rows) || [];
    const histTo = {};
    evs.forEach((e) => { if (e.to_state) histTo[e.to_state] = e.created_at; });
    const curIdx = STAGES.indexOf(selectedRow.status);
    const steps = STAGES.map((key, i) => {
      const reached = histTo[key] !== undefined || (curIdx >= 0 && i < curIdx);
      const cur = selectedRow.status === key;
      return { key, label: STATUS_LABEL[key], reached, cur, date: histTo[key] ? fmtDate(histTo[key]) : (cur ? 'now' : '') };
    });
    const trail = [...evs].reverse(); // newest first
    const acts = selectedRow.allowedActions || [];
    const primaryActs = acts.filter((a) => a !== 'rejected' && a !== 'draft');
    const canReject = acts.includes('rejected');
    const canResume = acts.includes('draft');
    const busy = busyId === selectedRow.id;

    return (
      <div style={{ ...S.detail, ...(isMobile ? S.detailMobile : {}) }}>
        {!isMobile && <div style={S.glowA} />}
        {!isMobile && <div style={S.glowB} />}

        {isMobile && (
          <div style={S.detailBack} onClick={() => setSelectedId(null)}>‹ Back to inbox</div>
        )}

        <div style={S.detailHead}>
          <div style={S.detailHeadLeft}>
            <div style={S.detailIcon}>
              <svg width="22" height="22" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d={iconFor(selectedRow.module_code)} /></svg>
            </div>
            <div>
              <div style={S.detailTitle}>{selectedRow.module_name || selectedRow.module_code}</div>
              <div style={S.detailSub}>
                {periodOf(selectedRow)}
                {selectedRow.owner_name ? <> · submitted by <b style={{ color: k.text }}>{selectedRow.owner_name}</b></> : null}
                {selectedRow.updated_at ? <> · {timeAgo(selectedRow.updated_at)}</> : null}
              </div>
            </div>
          </div>
          <span style={S.openDash} onClick={() => navigate(`/hub/dashboards/${selectedRow.module_code}`)}>Open full dashboard →</span>
        </div>

        {/* Stepper — dates derived from the audit trail */}
        <div style={S.stepper}>
          {steps.map((s, i) => (
            <div key={s.key} style={S.step}>
              {i < steps.length - 1 && <div style={{ ...S.stepLine, background: s.reached ? '#F3C036' : k.border }} />}
              <div style={{ ...S.stepDot, background: s.reached ? '#F3C036' : (s.cur ? 'rgba(243,192,54,.25)' : 'transparent'), border: (s.reached || s.cur) ? '2px solid #F3C036' : `2px solid ${k.border}`, color: s.reached ? '#1a1028' : k.faint }}>
                {s.reached ? '✓' : (s.cur ? '●' : '')}
              </div>
              <span style={{ ...S.stepLabel, color: (s.reached || s.cur) ? k.text : k.faint, fontWeight: s.cur ? 800 : 600 }}>{s.label}</span>
              <span style={S.stepDate}>{s.date}</span>
            </div>
          ))}
        </div>

        <div style={{ ...S.detailGrid, ...(isMobile ? S.detailGridMobile : {}) }}>
          {/* Audit trail */}
          <div style={S.trailCard}>
            <div style={S.cardTitle}>Audit trail</div>
            {!hist || hist.loading ? (
              <div style={S.trailNote}>Loading history…</div>
            ) : hist.error ? (
              <div style={S.trailNote}>{hist.error}</div>
            ) : trail.length === 0 ? (
              <div style={S.trailNote}>No history yet.</div>
            ) : (
              trail.map((ev, i) => (
                <div key={ev.id || i} style={S.trailRow}>
                  <div style={S.trailMarkCol}>
                    {ev.action_by_name
                      ? <span style={S.trailAvatar}>{initials(ev.action_by_name)}</span>
                      : <span style={S.trailDot} />}
                    {i < trail.length - 1 && <span style={S.trailConnector} />}
                  </div>
                  <div style={S.trailText}>
                    <span style={S.trailStates}>
                      {ev.from_state ? (STATUS_LABEL[ev.from_state] || ev.from_state) : '—'} → {STATUS_LABEL[ev.to_state] || ev.to_state}
                    </span>
                    <span style={S.trailMeta}>
                      {ev.action_by_name ? `${ev.action_by_name} · ` : ''}{fmtDateTime(ev.created_at)}
                    </span>
                    {ev.reason ? <div style={S.trailReason}>“{ev.reason}”</div> : null}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Action column — buttons strictly from allowedActions */}
          <div style={S.actionCol}>
            {error && <div style={S.alertErr}>{error}</div>}
            {(primaryActs.length > 0 || canResume) && (
              <div style={S.actionCard}>
                <div style={S.cardTitle}>Your action</div>
                <textarea
                  style={S.noteBox}
                  placeholder="Add a note (optional)…"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  disabled={busy}
                />
                {primaryActs.map((to) => (
                  <button key={to} type="button" style={S.primaryBtn} disabled={busy} onClick={() => act(selectedRow, to, note)}>
                    ✓ {ACTION_LABEL[to] || `→ ${STATUS_LABEL[to] || to}`}
                  </button>
                ))}
                {canResume && (
                  <button type="button" style={S.neutralBtn} disabled={busy} onClick={() => act(selectedRow, 'draft', note)}>
                    {ACTION_LABEL.draft}
                  </button>
                )}
                {primaryActs.length === 1 && (
                  <div style={S.actionHint}>Moves it to <b style={{ color: k.text }}>{STATUS_LABEL[primaryActs[0]]}</b> and notifies the next reviewer.</div>
                )}
              </div>
            )}

            {canReject && (
              <div style={S.rejectCard}>
                <div style={S.rejectHead}>
                  <span style={{ color: k.red, fontWeight: 700, fontSize: 13 }}>Send back to owner</span>
                  <span style={{ color: k.red, fontWeight: 700, fontSize: 10.5 }}>reason required</span>
                </div>
                <textarea
                  style={S.rejectBox}
                  placeholder="What needs to change?"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  disabled={busy}
                />
                <button type="button" style={S.rejectBtn} disabled={busy} onClick={() => act(selectedRow, 'rejected', rejectReason)}>Reject</button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  })() : (
    <div style={S.detailEmpty}>Select a submission to review.</div>
  );

  return (
    <div style={S.shell}>
      {/* App header */}
      <div style={S.appHeader}>
        <div style={S.brand}>
          <div style={S.brandName}>Abdul Latif Jameel</div>
          <div style={S.brandSub}>FINANCE</div>
        </div>
        <div style={S.headerRight}>
          {user && (
            <div style={S.userChip}>
              <div style={S.userAvatar}>{initials(user.name || user.email || 'U') || 'U'}</div>
              <span style={S.userName}>{user.name || user.email || 'User'}</span>
            </div>
          )}
          <button type="button" style={S.logoutBtn} onClick={() => { if (onLogout) onLogout(); navigate('/login'); }}>Logout</button>
        </div>
      </div>

      {isMobile ? (
        selectedRow ? Detail : Rail
      ) : (
        <div style={S.split}>
          {Rail}
          {Detail}
        </div>
      )}

      <style>{`@keyframes hrSpin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

// ---- dark-only token set (mirrors design 11b "dark") ----
const k = {
  text: '#ffffff', muted: 'rgba(255,255,255,0.64)', faint: 'rgba(255,255,255,0.42)',
  border: 'rgba(255,255,255,0.10)', input: 'rgba(255,255,255,0.06)', inset: 'rgba(0,0,0,0.18)',
  goldSoft: 'rgba(243,192,54,0.14)', goldInk: '#F3C036', red: '#fca5a5', green: '#86efac',
  glass: 'rgba(255,255,255,0.06)', glassBorder: 'rgba(255,255,255,0.14)',
};

const S = {
  shell: { minHeight: '100vh', background: 'linear-gradient(135deg, #1a1028 0%, #2d1f42 30%, #3d2856 60%, #4a3265 100%)', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif", color: '#fff', display: 'flex', flexDirection: 'column' },

  appHeader: { flexShrink: 0, background: '#1a1028', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 clamp(16px,4vw,40px)', height: 72 },
  brand: { display: 'flex', flexDirection: 'column', gap: 1 },
  brandName: { fontSize: 16, fontWeight: 600 },
  brandSub: { fontSize: 11, letterSpacing: '.14em', color: 'rgba(255,255,255,0.55)' },
  headerRight: { display: 'flex', alignItems: 'center', gap: 10 },
  userChip: { display: 'flex', alignItems: 'center', gap: 10, padding: '6px 12px 6px 6px', border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.05)', borderRadius: 12 },
  userAvatar: { width: 30, height: 30, borderRadius: 8, background: '#F3C036', color: '#1a1028', fontWeight: 700, fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  userName: { fontSize: 13, fontWeight: 600 },
  logoutBtn: { height: 40, padding: '0 14px', border: '1px solid rgba(255,255,255,0.14)', borderRadius: 10, background: 'transparent', color: 'rgba(255,255,255,0.75)', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' },

  split: { flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '390px minmax(0,1fr)' },

  rail: { borderRight: `1px solid ${k.border}`, background: 'rgba(0,0,0,0.16)', display: 'flex', flexDirection: 'column', minHeight: 0 },
  railMobile: { borderRight: 'none', flex: 1 },
  railHead: { padding: '18px 22px 12px', display: 'flex', flexDirection: 'column', gap: 12 },
  crumbs: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: k.muted },
  crumbLink: { cursor: 'pointer' },
  crumbSep: { color: k.faint },
  railTitleRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  titleWrap: { display: 'flex', alignItems: 'center', gap: 10 },
  title: { fontSize: 26, fontWeight: 700, letterSpacing: '-0.5px' },
  countPill: { padding: '3px 10px', borderRadius: 12, background: '#F3C036', color: '#1a1028', fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap' },
  allPending: { fontSize: 12, fontWeight: 700, color: k.goldInk, whiteSpace: 'nowrap', cursor: 'pointer' },
  searchBox: { height: 40, padding: '0 12px', borderRadius: 10, background: k.input, border: `1px solid ${k.border}`, display: 'flex', alignItems: 'center', gap: 8, color: k.faint },
  searchInput: { flex: 1, background: 'transparent', border: 'none', outline: 'none', color: k.text, fontSize: 12.5, fontFamily: 'inherit' },
  filters: { display: 'flex', gap: 6, flexWrap: 'wrap' },
  filterChip: { padding: '5px 10px', borderRadius: 14, fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap', background: 'transparent', color: k.muted, border: `1px solid ${k.border}`, cursor: 'pointer' },
  filterChipOn: { background: '#F3C036', color: '#1a1028', border: '1px solid #F3C036' },

  railList: { flex: 1, overflowY: 'auto', paddingBottom: 12 },
  groupLabel: { padding: '12px 22px 6px', fontSize: 10.5, fontWeight: 800, letterSpacing: '.1em', textTransform: 'uppercase' },
  listCard: { margin: '0 10px 4px', padding: 12, borderRadius: 12, display: 'grid', gridTemplateColumns: '36px minmax(0,1fr) auto', gap: 12, alignItems: 'center', background: 'transparent', border: '1px solid transparent', cursor: 'pointer' },
  listCardOn: { background: 'rgba(243,192,54,0.12)', border: '1px solid rgba(243,192,54,0.45)' },
  listIcon: { width: 36, height: 36, borderRadius: 10, background: k.goldSoft, color: k.goldInk, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  listBody: { display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 },
  listTop: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  listModule: { fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  listAgo: { fontSize: 11, color: k.faint, whiteSpace: 'nowrap' },
  listMid: { display: 'flex', alignItems: 'center', gap: 8 },
  listPeriod: { fontSize: 12, color: k.muted, whiteSpace: 'nowrap' },
  statusChip: { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 8px', borderRadius: 10, fontSize: 10.5, fontWeight: 700, whiteSpace: 'nowrap', background: 'rgba(243,192,54,0.14)', color: k.goldInk },
  statusChipRed: { background: 'rgba(239,68,68,0.14)', color: k.red },
  statusDot: { width: 5, height: 5, borderRadius: '50%' },
  dotRow: { display: 'flex', alignItems: 'center', gap: 3 },
  progDot: { flex: 1, height: 3, borderRadius: 2 },
  chevron: { color: k.faint, fontSize: 18 },

  spinner: { width: 36, height: 36, margin: '80px auto', border: '4px solid rgba(255,255,255,0.1)', borderTopColor: '#F3C036', borderRadius: '50%', animation: 'hrSpin 0.8s linear infinite' },
  empty: { margin: '24px 16px', padding: '40px 20px', textAlign: 'center', color: 'rgba(255,255,255,0.55)', border: '1px dashed rgba(255,255,255,0.15)', borderRadius: 14, fontSize: 14 },

  detail: { position: 'relative', overflow: 'auto', padding: '22px 32px 28px', display: 'flex', flexDirection: 'column', gap: 16, minHeight: 0 },
  detailMobile: { flex: 1, padding: '16px 16px 28px' },
  detailEmpty: { display: 'flex', alignItems: 'center', justifyContent: 'center', color: k.faint, fontSize: 14 },
  detailBack: { fontSize: 13, fontWeight: 600, color: k.muted, cursor: 'pointer', marginBottom: 2 },
  glowA: { position: 'absolute', top: 60, right: -160, width: 520, height: 520, borderRadius: '50%', background: 'radial-gradient(circle, rgba(243,192,54,.16) 0%, transparent 65%)', pointerEvents: 'none' },
  glowB: { position: 'absolute', bottom: -220, left: 60, width: 520, height: 520, borderRadius: '50%', background: 'radial-gradient(circle, rgba(168,85,247,.16) 0%, transparent 65%)', pointerEvents: 'none' },

  detailHead: { position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' },
  detailHeadLeft: { display: 'flex', alignItems: 'center', gap: 14 },
  detailIcon: { width: 48, height: 48, borderRadius: 13, background: k.goldSoft, color: k.goldInk, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  detailTitle: { fontSize: 24, fontWeight: 700, letterSpacing: '-0.5px' },
  detailSub: { fontSize: 12.5, color: k.muted, marginTop: 3 },
  openDash: { height: 40, padding: '0 14px', borderRadius: 10, border: `1px solid ${k.glassBorder}`, background: k.glass, fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center', whiteSpace: 'nowrap', cursor: 'pointer' },

  stepper: { position: 'relative', padding: '16px 18px 14px', borderRadius: 16, background: k.glass, border: `1px solid ${k.glassBorder}`, display: 'flex', alignItems: 'flex-start', overflowX: 'auto' },
  step: { flex: 1, minWidth: 80, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, position: 'relative' },
  stepLine: { position: 'absolute', top: 13, left: '50%', width: '100%', height: 2 },
  stepDot: { position: 'relative', width: 28, height: 28, borderRadius: '50%', fontSize: 12, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  stepLabel: { fontSize: 11, textAlign: 'center', whiteSpace: 'nowrap' },
  stepDate: { fontSize: 10, color: k.faint, whiteSpace: 'nowrap' },

  detailGrid: { position: 'relative', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 330px', gap: 16, alignItems: 'start' },
  detailGridMobile: { gridTemplateColumns: '1fr' },

  trailCard: { padding: '16px 18px', borderRadius: 16, background: k.glass, border: `1px solid ${k.glassBorder}`, display: 'flex', flexDirection: 'column', gap: 2 },
  cardTitle: { fontSize: 14, fontWeight: 700, paddingBottom: 10 },
  trailNote: { fontSize: 12.5, color: 'rgba(255,255,255,0.5)', paddingBottom: 6 },
  trailRow: { display: 'grid', gridTemplateColumns: '30px minmax(0,1fr)', gap: 12 },
  trailMarkCol: { display: 'flex', flexDirection: 'column', alignItems: 'center' },
  trailAvatar: { width: 28, height: 28, borderRadius: 8, background: k.goldSoft, color: k.goldInk, fontSize: 10.5, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  trailDot: { width: 10, height: 10, borderRadius: '50%', background: '#F3C036', marginTop: 6, flexShrink: 0, boxShadow: '0 0 8px rgba(243,192,54,0.6)' },
  trailConnector: { flex: 1, width: 1.5, background: k.border, minHeight: 12, marginTop: 2 },
  trailText: { padding: '4px 0 14px', display: 'flex', flexDirection: 'column', gap: 2 },
  trailStates: { fontSize: 13, fontWeight: 700 },
  trailMeta: { fontSize: 11.5, color: k.muted },
  trailReason: { fontSize: 12.5, color: 'rgba(255,255,255,0.6)', marginTop: 2, fontStyle: 'italic' },

  actionCol: { display: 'flex', flexDirection: 'column', gap: 12 },
  alertErr: { padding: '10px 14px', borderRadius: 8, background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', fontSize: 13 },
  actionCard: { padding: 18, borderRadius: 16, background: k.glass, border: `1px solid ${k.glassBorder}`, display: 'flex', flexDirection: 'column', gap: 12 },
  noteBox: { minHeight: 70, borderRadius: 10, background: k.input, border: `1px solid ${k.border}`, padding: '10px 12px', fontSize: 12.5, color: k.text, fontFamily: 'inherit', resize: 'vertical', outline: 'none' },
  primaryBtn: { height: 46, borderRadius: 11, background: '#F3C036', color: '#1a1028', fontSize: 14.5, fontWeight: 800, border: 'none', cursor: 'pointer', fontFamily: 'inherit', boxShadow: '0 8px 24px rgba(243,192,54,.22)' },
  neutralBtn: { height: 44, borderRadius: 10, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.18)', color: '#fff', fontSize: 13.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' },
  actionHint: { fontSize: 11.5, color: k.muted, lineHeight: 1.45, textAlign: 'center' },
  rejectCard: { padding: '16px 18px', borderRadius: 16, border: '1px solid rgba(239,68,68,0.35)', background: 'rgba(239,68,68,0.06)', display: 'flex', flexDirection: 'column', gap: 10 },
  rejectHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' },
  rejectBox: { minHeight: 64, borderRadius: 8, background: k.input, border: '1px solid rgba(239,68,68,0.35)', padding: '10px 12px', fontSize: 12.5, color: k.text, fontFamily: 'inherit', resize: 'vertical', outline: 'none' },
  rejectBtn: { height: 42, borderRadius: 10, border: '1px solid rgba(239,68,68,0.55)', background: 'transparent', color: '#fca5a5', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' },
};
