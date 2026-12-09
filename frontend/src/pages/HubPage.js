import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  HUB_SHELL,
  ICON_PATHS,
  buildCategoryChildren,
  buildLevel1Tiles,
  getShellEntry,
  getHubTheme,
} from '../config/moduleConfig';
import { dashboardsAPI, workflowAPI } from '../services/api';
import HubTile from '../hub/HubTile';
import UserIdentityCard from '../hub/UserIdentityCard';
import AccessDeniedModal from '../hub/AccessDeniedModal';

// =============================================
// HubPage
// =============================================
// Single component handles BOTH levels via URL routing (Rule 13 #1, #7):
//   /hub                       → Level 1 (top-level tiles)
//   /hub/:categoryId           → Level 2 (drilldown view of a category)
//
// N-level future support: add /hub/:categoryId/:childId etc. and the
// same component pattern extends without rewriting state machinery.
// React Router params are the navigation stack; no pageStack state needed.
//
// RESTYLE (01_Login___Hub.dc.html): plum + gold, dark/light theme (no longer
// forced dark). All DB-driven topology, access filtering, drilldown, admin
// "+ New Dashboard", AccessDeniedModal and UserIdentityCard are UNCHANGED.
// =============================================

export default function HubPage({ user, onLogout }) {
  const navigate = useNavigate();
  const { categoryId } = useParams();
  const isCategoryView = !!categoryId;

  // API-fetched module access (the "fill" data)
  const [apiModules, setApiModules] = useState(null);     // null = loading, [] = loaded empty, [...] = ok
  const [dbModules, setDbModules] = useState(null);       // 8a-2: all active modules + meta (listModules); null until loaded
  const [apiError, setApiError] = useState(null);
  const [loading, setLoading] = useState(true);

  // Access denied modal state
  const [deniedTile, setDeniedTile] = useState(null);

  // RESTYLE: My Inbox "N awaiting" badge count (GET /workflow/my-inbox length).
  const [inboxCount, setInboxCount] = useState(0);

  // MOBILE — canonical isMobile pattern (layout-only).
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // RESTYLE: honor the saved theme (shared 'hcd-theme' key with the dashboard)
  // instead of forcing dark. Dark + light both supported.
  const [theme, setTheme] = useState(() => localStorage.getItem('hcd-theme') || 'dark');
  useEffect(() => {
    document.body.setAttribute('data-theme', theme);
    localStorage.setItem('hcd-theme', theme);
  }, [theme]);
  const light = theme === 'light';
  const k = getHubTheme(light);

  // Fetch user's module access on mount.
  // Cache-first per Rule 4: optimistically use last-known result while
  // refreshing in background. Falls back to empty list on error so the
  // Hub still renders (function_head with no access still sees locked
  // tiles, not a broken page).
  useEffect(() => {
    let cancelled = false;

    // Try cache first
    const cached = localStorage.getItem('hcd_my_dashboard_access');
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          setApiModules(parsed);
          setLoading(false);
        }
      } catch (_) { /* ignore */ }
    }

    // 8a-2: module registry (meta + category). Cache-first, non-fatal.
    const cachedDb = localStorage.getItem('hcd_dashboard_modules');
    if (cachedDb) {
      try { const p = JSON.parse(cachedDb); if (Array.isArray(p)) setDbModules(p); } catch (_) { /* ignore */ }
    }
    dashboardsAPI.listModules()
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : [];
        setDbModules(list);
        localStorage.setItem('hcd_dashboard_modules', JSON.stringify(list));
      })
      .catch((err) => {
        if (cancelled) return;
        // Non-fatal: fall back to my-access-only rendering (old behavior).
        console.error('[Hub] /api/dashboards/modules failed (non-fatal):', err);
      });

    // RESTYLE: inbox count for the "N awaiting" badge. Non-fatal (cosmetic) —
    // mirrors the dbModules fetch pattern; a failure just hides the badge.
    workflowAPI.getMyInbox()
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : []);
        setInboxCount(list.length);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('[Hub] /api/workflow/my-inbox failed (non-fatal):', err);
      });

    // Always refresh from server
    dashboardsAPI.getMyAccess()
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : [];
        setApiModules(list);
        setApiError(null);
        localStorage.setItem('hcd_my_dashboard_access', JSON.stringify(list));
      })
      .catch((err) => {
        if (cancelled) return;
        // Rule 5: visible (in-page) error, not silent. Logs + sets state.
        // We DON'T blank out the cached data if we had any.
        console.error('[Hub] /api/dashboards/my-access failed:', err);
        setApiError(err.message || 'Could not load module access.');
        if (apiModules == null) setApiModules([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, []);

  // Resolve the entry for the current category (Level 2)
  const categoryEntry = useMemo(() => {
    if (!isCategoryView) return null;
    const entry = getShellEntry(categoryId);
    return entry && entry.type === 'category' ? entry : null;
  }, [isCategoryView, categoryId]);

  // If the URL points to an unknown category, redirect to Level 1
  useEffect(() => {
    if (isCategoryView && !categoryEntry) {
      navigate('/hub', { replace: true });
    }
  }, [isCategoryView, categoryEntry, navigate]);

  // Build tiles for the current view
  const level1Tiles = useMemo(() => buildLevel1Tiles(), []);
  const level2Tiles = useMemo(() => {
    if (!categoryEntry) return [];
    const isAdminUser = !!(user && String(user.role || '').toLowerCase() === 'admin');
    // Pass dbModules only once loaded; until then (or on failure) buildCategoryChildren
    // falls back to the my-access-only path — identical to pre-8a-2 behavior.
    return buildCategoryChildren(categoryEntry.id, apiModules || [], dbModules || undefined, isAdminUser);
  }, [categoryEntry, apiModules, dbModules, user]);

  // Permission resolution per tile.
  // Locked = the user cannot click into this tile.
  // For Level 1 modules (Annual Plan): not locked (existing app gates internally).
  // For Level 1 category (HR Dashboards): not locked — drilldown shows what's locked.
  // For Level 2 dashboard tiles: locked if NOT admin AND not present in apiModules.
  function isTileLocked(tile) {
    if (tile.type === 'category') return false;
    if (tile.type === 'module' && !tile.parent) return false; // top-level static module (Annual Plan)
    // L2 dashboard: presence in apiModules means user has access
    if (user && user.role && user.role.toLowerCase() === 'admin') return false;
    if (!Array.isArray(apiModules)) return true;
    return !apiModules.some((m) => m.code === tile.moduleCode);
  }

  // Click handler — dispatched by HubTile
  function handleTileClick(tile) {
    if (tile.type === 'category') {
      navigate(`/hub/${encodeURIComponent(tile.id)}`);
      return;
    }
    // Module — check lock first
    if (isTileLocked(tile)) {
      setDeniedTile(tile);
      return;
    }
    // Navigate to its route
    if (tile.route) {
      navigate(tile.route);
    }
  }

  // Logout via the onLogout prop (which clears tokens/cache),
  // then send the user to login.
  function handleLogout() {
    if (onLogout) onLogout();
    navigate('/login');
  }

  // Back to Level 1 (used in breadcrumb)
  function goLevel1() {
    navigate('/hub');
  }

  // + New Dashboard (admin-only). 8a-3: active for admins → the AdminPage
  // Dashboards tab (create/edit/activate modules). Non-admins keep the
  // disabled tooltip state unchanged.
  function handleNewAction() {
    navigate('/admin?tab=dashboards');
  }

  // Render
  const isAdmin = user && user.role && user.role.toLowerCase() === 'admin';
  const firstName = (user && user.name ? String(user.name).trim().split(/\s+/)[0] : '') || 'there';
  const styles = hubStyles(k);

  // Badge count per tile (My Inbox only).
  const tileBadge = (tile) => (tile.id === 'my_inbox' ? inboxCount : 0);

  return (
    <div style={styles.stage}>
      <style>{`
        @keyframes hubFloat1 { 0%,100% { transform: translate(0,0);} 50% { transform: translate(30px,-20px);} }
        @keyframes hubFloat2 { 0%,100% { transform: translate(0,0);} 50% { transform: translate(-20px,30px);} }
        @keyframes hubFadeInUp { from { opacity:0; transform: translateY(20px);} to { opacity:1; transform: translateY(0);} }
      `}</style>

      {/* ===== Dark header bar (plum in both themes) ===== */}
      <div style={{ ...styles.headerBar, ...(isMobile ? styles.headerBarMobile : {}) }}>
        <svg viewBox="0 0 180 50" style={styles.logo}>
          <text x="0" y="28" fontFamily="Inter, sans-serif" fontSize="18" fontWeight="600" fill="#ffffff">Abdul Latif Jameel</text>
          <text x="0" y="44" fontFamily="Inter, sans-serif" fontSize="12" fontWeight="500" fill="rgba(255,255,255,0.5)">FINANCE</text>
        </svg>
        <div style={{ ...styles.headerRight, ...(isMobile ? styles.headerRightMobile : {}) }}>
          <UserIdentityCard user={user} />
          <button type="button" style={styles.themeToggle} onClick={() => setTheme((v) => (v === 'dark' ? 'light' : 'dark'))}
            title={light ? 'Switch to dark' : 'Switch to light'} aria-label="Toggle theme">
            {light ? '☀️' : '🌙'}
          </button>
          <button type="button" style={styles.logoutBtn} onClick={handleLogout}
            onMouseEnter={(e) => Object.assign(e.currentTarget.style, styles.logoutBtnHover)}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'rgba(255,255,255,0.7)'; e.currentTarget.style.borderColor = 'rgba(255,255,255,0.14)'; }}>
            Logout
          </button>
        </div>
      </div>

      {/* ===== Content ===== */}
      <div style={{ ...styles.content, ...(isMobile ? styles.contentMobile : {}) }}>
        <div style={styles.orbGold} />
        <div style={styles.orbViolet} />

        {/* Optional API error banner (Rule 5 — visible error) */}
        {apiError && (
          <div style={styles.errorBanner}>
            Couldn&apos;t refresh module access. Showing last-known. <span style={styles.errorDetail}>({apiError})</span>
          </div>
        )}

        {/* LEVEL 1 */}
        {!isCategoryView && (
          <div style={styles.fadeIn}>
            <div style={{ ...styles.hero, ...(isMobile ? styles.heroMobile : {}) }}>
              <div style={styles.eyebrow}>Human Capital Hub</div>
              <div style={styles.welcome}>Welcome back, {firstName}</div>
            </div>
            <div style={{ ...styles.grid, ...styles.gridLevel1, ...(isMobile ? styles.gridMobile : {}) }}>
              {level1Tiles.map((tile) => (
                <HubTile
                  key={tile.id}
                  tile={tile}
                  locked={isTileLocked(tile)}
                  onClick={handleTileClick}
                  k={k}
                  badge={tileBadge(tile)}
                  mobile={isMobile}
                />
              ))}
            </div>
          </div>
        )}

        {/* LEVEL 2 */}
        {isCategoryView && categoryEntry && (
          <div style={styles.fadeIn}>
            <div style={{ ...styles.l2Header, ...(isMobile ? styles.l2HeaderMobile : {}) }}>
              <div style={styles.breadcrumb}>
                <a onClick={goLevel1} style={styles.breadcrumbLink}
                  onMouseEnter={(e) => Object.assign(e.currentTarget.style, styles.breadcrumbLinkHover)}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = k.muted; }}>
                  <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18"/>
                  </svg>
                  Hub
                </a>
                <span style={styles.breadcrumbSep}>/</span>
                <span style={styles.breadcrumbCurrent}>{categoryEntry.title}</span>
              </div>
              <div style={styles.l2TitleRow}>
                <div>
                  <div style={styles.l2Title}>{categoryEntry.title}</div>
                </div>
                {/* + New action — admin-only, active affordance (8a-3) */}
                {isAdmin && categoryEntry.allowsCreation && (
                  <button
                    type="button"
                    style={styles.headerAction}
                    title="Create a new dashboard"
                    onClick={handleNewAction}
                    onMouseEnter={(e) => Object.assign(e.currentTarget.style, styles.headerActionHover)}
                    onMouseLeave={(e) => Object.assign(e.currentTarget.style, styles.headerAction)}
                  >
                    <span style={styles.plusGlyph}>+</span>
                    {(categoryEntry.newActionLabel || '+ New Item').replace(/^\+\s*/, '')}
                  </button>
                )}
              </div>
            </div>

            {loading && level2Tiles.length === 0 && (
              <div style={styles.loadingNote}>Loading dashboards…</div>
            )}

            <div style={{ ...styles.grid, ...styles.gridLevel2, ...(isMobile ? styles.gridMobile : {}) }}>
              {level2Tiles.map((tile) => (
                <HubTile
                  key={tile.id}
                  tile={tile}
                  locked={isTileLocked(tile)}
                  onClick={handleTileClick}
                  k={k}
                  mobile={isMobile}
                />
              ))}
            </div>

            {!loading && level2Tiles.length === 0 && (
              <div style={styles.emptyNote}>
                No dashboards available in this category yet.
              </div>
            )}
          </div>
        )}

        <div style={{ ...styles.footer, ...(isMobile ? styles.footerMobile : {}) }}>Human Capital Hub</div>
      </div>

      <AccessDeniedModal
        open={!!deniedTile}
        onClose={() => setDeniedTile(null)}
        moduleName={deniedTile?.title}
        moduleCode={deniedTile?.moduleCode}
        userFunction={user?.function}
        userFunctionNote={deniedFunctionNote(user, deniedTile)}
        requiredAccess={deniedTile?.requiredAccess || ['viewer', 'owner']}
      />
    </div>
  );
}

// Build a small helper-note string for the modal.
// E.g. "auto-mapped to HR_OPS only" if function maps to single module.
function deniedFunctionNote(user, tile) {
  if (!user || !user.function) return null;
  const FUNCTION_TO_MODULE_MAP = { OP: 'HR_OPS', 'T&A': 'TA', 'D&C': 'L&D', SBM: 'HR_SYS' };
  const mapped = FUNCTION_TO_MODULE_MAP[user.function];
  if (mapped) return `auto-mapped to ${mapped} only`;
  return 'no auto-mapping — admin must grant access';
}

// Theme-aware styles. Header bar stays plum (#1a1028) in both themes — the
// body + tiles follow the palette.
function hubStyles(k) {
  return {
    stage: {
      position: 'relative',
      minHeight: '100vh',
      overflow: 'hidden',
      background: k.flat,
      fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
      color: k.text,
    },
    headerBar: {
      position: 'relative', zIndex: 10,
      background: '#1a1028', color: '#fff',
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '0 48px', height: 76, flexShrink: 0,
    },
    headerBarMobile: {
      height: 'auto', padding: '14px 16px', flexDirection: 'column',
      alignItems: 'stretch', gap: 12,
    },
    logo: { height: 44, width: 'auto', display: 'block' },
    headerRight: { display: 'flex', alignItems: 'center', gap: 10 },
    headerRightMobile: { justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
    themeToggle: {
      width: 40, height: 40, borderRadius: 10,
      background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)',
      color: '#fff', fontSize: 15, cursor: 'pointer', lineHeight: 1,
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      transition: 'all 0.15s ease',
    },
    logoutBtn: {
      background: 'transparent', color: 'rgba(255,255,255,0.7)',
      border: '1px solid rgba(255,255,255,0.14)',
      padding: '10px 14px', borderRadius: 10,
      fontFamily: 'inherit', fontSize: 12, fontWeight: 500,
      cursor: 'pointer', transition: 'all 0.15s ease',
    },
    logoutBtnHover: {
      background: 'rgba(239,68,68,0.12)', borderColor: 'rgba(239,68,68,0.4)', color: '#ef4444',
    },
    content: {
      position: 'relative', zIndex: 1,
      width: 1080, maxWidth: '100%', margin: '0 auto',
      padding: '0 48px', minHeight: 'calc(100vh - 76px)',
    },
    contentMobile: { width: '100%', padding: '0 16px' },
    orbGold: {
      position: 'absolute', top: 120, left: -120,
      width: 520, height: 520, borderRadius: '50%',
      background: `radial-gradient(circle, ${k.orbGold} 0%, transparent 65%)`,
      pointerEvents: 'none', animation: 'hubFloat1 9s ease-in-out infinite', zIndex: 0,
    },
    orbViolet: {
      position: 'absolute', top: 160, right: -140,
      width: 560, height: 560, borderRadius: '50%',
      background: `radial-gradient(circle, ${k.orbViolet} 0%, transparent 65%)`,
      pointerEvents: 'none', animation: 'hubFloat2 11s ease-in-out infinite', zIndex: 0,
    },
    fadeIn: { animation: 'hubFadeInUp 0.5s ease', position: 'relative', zIndex: 5 },
    errorBanner: {
      position: 'relative', zIndex: 5, marginTop: 16,
      padding: '10px 14px',
      background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
      borderRadius: 8, color: '#fca5a5', fontSize: 12,
    },
    errorDetail: { color: 'rgba(252,165,165,0.6)' },
    hero: {
      position: 'relative', zIndex: 5,
      paddingTop: 56, display: 'flex', flexDirection: 'column', gap: 6,
    },
    heroMobile: { paddingTop: 28 },
    eyebrow: {
      fontSize: 13, fontWeight: 600, color: k.goldInk,
      letterSpacing: '0.06em', textTransform: 'uppercase',
    },
    welcome: { fontSize: 34, fontWeight: 700, letterSpacing: '-0.8px', color: k.text },
    grid: { position: 'relative', zIndex: 5, display: 'grid', gap: 20, paddingTop: 32 },
    gridLevel1: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
    gridLevel2: { gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))' },
    gridMobile: { gridTemplateColumns: '1fr', gap: 12, paddingTop: 20 },
    l2Header: { position: 'relative', zIndex: 5, paddingTop: 28 },
    l2HeaderMobile: { paddingTop: 20 },
    breadcrumb: {
      display: 'flex', alignItems: 'center', gap: 8,
      fontSize: 12, color: k.muted, marginBottom: 18,
    },
    breadcrumbLink: {
      color: k.muted, textDecoration: 'none',
      display: 'inline-flex', alignItems: 'center', gap: 6,
      padding: '6px 10px', borderRadius: 6,
      transition: 'all 0.15s ease', cursor: 'pointer',
    },
    breadcrumbLinkHover: { background: k.pill, color: k.goldInk },
    breadcrumbSep: { color: k.faint },
    breadcrumbCurrent: { color: k.text, fontWeight: 600 },
    l2TitleRow: {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      gap: 16, flexWrap: 'wrap',
    },
    l2Title: { fontSize: 24, fontWeight: 700, letterSpacing: '-0.5px', color: k.text },
    headerAction: {
      display: 'inline-flex', alignItems: 'center', gap: 8,
      padding: '9px 14px 9px 12px',
      background: k.goldSoft,
      border: `1.5px dashed ${k.goldLine}`,
      borderRadius: 10, color: k.goldInk,
      fontFamily: 'inherit', fontSize: 12.5, fontWeight: 600, letterSpacing: '0.2px',
      cursor: 'pointer', transition: 'all 0.2s ease', opacity: 1,
    },
    headerActionHover: {
      display: 'inline-flex', alignItems: 'center', gap: 8,
      padding: '9px 14px 9px 12px',
      background: k.goldSoft,
      border: `1.5px dashed ${k.goldInk}`,
      borderRadius: 10, color: k.goldInk,
      fontFamily: 'inherit', fontSize: 12.5, fontWeight: 600, letterSpacing: '0.2px',
      cursor: 'pointer', transition: 'all 0.2s ease',
      transform: 'translateY(-1px)',
    },
    plusGlyph: {
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      width: 18, height: 18, borderRadius: '50%',
      border: `1.5px solid ${k.goldLine}`, fontSize: 13, fontWeight: 400, lineHeight: 1,
    },
    loadingNote: {
      position: 'relative', zIndex: 5,
      textAlign: 'center', padding: '40px 24px', color: k.muted, fontSize: 13,
    },
    emptyNote: {
      position: 'relative', zIndex: 5,
      textAlign: 'center', padding: '40px 24px', color: k.muted, fontSize: 13,
    },
    footer: {
      position: 'relative', zIndex: 5,
      padding: '48px 0 60px', textAlign: 'center',
      color: k.faint, fontSize: 11, letterSpacing: '0.3px',
    },
    footerMobile: { padding: '36px 0 48px' },
  };
}
