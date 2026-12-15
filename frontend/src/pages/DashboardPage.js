import React, { useState, useEffect, useCallback } from 'react';

import { activitiesAPI } from '../services/api';
import { exportToPDF } from '../utils/pdfExport';
import { useNavigate } from 'react-router-dom';
import '../styles/dashboard.css';

const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const quarters = { Q1:['Jan','Feb','Mar'], Q2:['Apr','May','Jun'], Q3:['Jul','Aug','Sep'], Q4:['Oct','Nov','Dec'] };
const statusIcons = { Scheduled:'🗓️', Progressing:'⏳', Completed:'✅', Delayed:'🔴', 'On Hold':'⏸️', Canceled:'❌', 'Completed Early':'⭐' };
const ownerClassMap = { OP:'op','D&C':'dc','T&A':'ta',OD:'od','Com&Bn':'cb',SBM:'sbm',ALL:'all','T&A/D&C':'ta','OD/D&C':'od','OD/SBM':'od','OD/Com&Bn':'od' };

// Sort order: by function (OP→D&C→T&A→OD→Com&Bn→SBM→ALL) then by earliest due date
const ownerOrder = {OP:0,'D&C':1,'T&A':2,OD:3,'Com&Bn':4,SBM:5,ALL:6};
function getOwnerOrder(o) { const f = o.split('/')[0].trim(); return ownerOrder[f] !== undefined ? ownerOrder[f] : 99; }
function getEarliestMonth(dd) { if (!dd || dd.length === 0) return 99; return Math.min(...dd.map(m => months.indexOf(m)).filter(i => i >= 0)); }
function sortActivities(items) {
  return [...items].sort((a, b) => {
    // First sort by category (Activities → Maintenance → Reports)
    const catOrder = {'Activities/Programs/Projects':0,'Maintenance Projects':1,'Reports':2};
    const catDiff = (catOrder[a.category]||0) - (catOrder[b.category]||0);
    if (catDiff !== 0) return catDiff;
    // Then by owner function order
    const ownerDiff = getOwnerOrder(a.owner) - getOwnerOrder(b.owner);
    if (ownerDiff !== 0) return ownerDiff;
    // Then by earliest due date
    return getEarliestMonth(a.dueDates) - getEarliestMonth(b.dueDates);
  });
}

// Map API fields to frontend fields
function mapActivity(a) {
  const raw = a.due_dates || a.dueDates || [];
  return {
    ...a,
    activity: a.name || a.activity || '',
    dueDates: [...raw].sort((x, y) => months.indexOf(x) - months.indexOf(y)),
    monthStatus: a.month_status || a.monthStatus || {},
  };
}

function getMonthDisplay(item, month) {
  if (!item.dueDates.includes(month)) return null;
  const ms = item.monthStatus?.[month] || '';
  // Check month-level status first
  if (ms === 'Completed') return { icon: '✅', isIcon: true };
  if (ms === 'Delayed') return { icon: '🔴', isIcon: true };
  if (ms === 'Completed Early') return { icon: '⭐', isIcon: true };
  // Then check overall status
  if (item.status === 'Completed Early') return { icon: '⭐', isIcon: true };
  if (item.status === 'Completed') return { icon: '✅', isIcon: true };
  // Default: scheduled (gold box with letter)
  return { letter: month.charAt(0), isIcon: false };
}

const DashboardPage = ({ user, onLogout }) => {
  const [theme, setTheme] = useState(() => localStorage.getItem('hcd-theme') || 'dark');
  // Load from cache instantly if available
  const [allData, setAllData] = useState(() => {
    try {
      const cached = localStorage.getItem('hcd_activities_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return sortActivities(parsed.map(mapActivity));
      }
    } catch (e) {}
    return [];
  });
  const [filteredData, setFilteredData] = useState(() => {
    try {
      const cached = localStorage.getItem('hcd_activities_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return sortActivities(parsed.map(mapActivity));
      }
    } catch (e) {}
    return [];
  });
  const [currentView, setCurrentView] = useState('timeline');
  const [filters, setFilters] = useState({ function:'all', category:'all', status:'all', month:'all' });
  const [searchQuery, setSearchQuery] = useState('');
  const navigate = useNavigate();
  const [activeCard, setActiveCard] = useState(null);
  const [dataLoaded, setDataLoaded] = useState(() => {
    try { const c = localStorage.getItem('hcd_activities_cache'); return c && JSON.parse(c).length > 0; } catch(e) { return false; }
  });
  const [apiError, setApiError] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [collapsedCats, setCollapsedCats] = useState({});
  const [menuOpen, setMenuOpen] = useState(false); // mobile header avatar menu (presentation only)
  // #04 (17b) VIEW-LAYER ONLY: Timeline quarter lens (Year/Q1–Q4). Default
  // 'all' → 12 columns + every activity renders (byte-identical to today). It
  // never touches data/API/CRUD/PDF — only which month columns the Timeline
  // shows and which activities it lists, all client-side and reversible.
  const [tlQuarter, setTlQuarter] = useState('all');
  // Phase 2.5: multi-year. The selected year is REMEMBERED within a browser
  // session (sessionStorage) so Dashboard→Admin→Dashboard keeps your year. A
  // brand-new session has no stored value → first paint is 2026, byte-identical
  // to the live plan (Rule 9). `years` populates from the DB (always incl 2026).
  const [selectedYear, setSelectedYear] = useState(() => {
    try {
      const stored = parseInt(sessionStorage.getItem('hcd_selected_year'), 10);
      if (Number.isInteger(stored) && stored >= 2000 && stored <= 2100) return stored;
    } catch (e) {}
    return 2026;
  });
  const [years, setYears] = useState([2026]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Phase 2.5 RESTRUCTURE: the dashboard is now VIEW-ONLY for years — it lists
  // the VISIBLE years as switch tabs and exports the selected year. All year
  // MANAGEMENT (add / hide / unhide / delete) moved to the Admin panel.
  // Inline authed fetch (mirrors services/api.js) so api.js stays untouched.
  const API_BASE = process.env.REACT_APP_API_URL || 'https://hcd-app.up.railway.app/api';
  const authFetch = useCallback((path, opts = {}) => {
    const token = localStorage.getItem('hcd_token');
    return fetch(`${API_BASE}/activities/stats/years${path}`, {
      ...opts,
      headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  }, [API_BASE]);

  const loadYears = useCallback(() => {
    authFetch('')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        const ys = Array.from(new Set([...(Array.isArray(list) ? list : []), 2026])).map(Number).sort((a, b) => a - b);
        setYears(ys);
        // If the remembered/selected year is no longer VISIBLE (hidden or
        // deleted by an admin), fall back to 2026 (the active plan). The default
        // never auto-jumps to the latest year — Rule 9.
        setSelectedYear((cur) => (ys.includes(cur) ? cur : 2026));
      })
      .catch(() => { /* non-fatal: keep [2026] */ });
  }, [authFetch]);

  useEffect(() => { loadYears(); }, [loadYears]);

  // Remember the selected year for THIS browser session only (sessionStorage,
  // not localStorage) so a brand-new session still first-paints 2026 (Rule 9),
  // while Dashboard↔Admin navigation within a session keeps the chosen year.
  useEffect(() => {
    try { sessionStorage.setItem('hcd_selected_year', String(selectedYear)); } catch (e) {}
  }, [selectedYear]);

  // Load from API for the selected year, update cache. The 2026 load uses the
  // legacy cache key (byte-identical to today); other years fetch fresh.
  useEffect(() => {
    // Phase 2.5 FIX: cancellation so a slower earlier fetch (e.g. 2026) can't
    // resolve AFTER a newer one (2027) and overwrite allData — each effect run
    // applies ONLY its own selectedYear's result.
    let cancelled = false;
    const loadFromAPI = async () => {
      try {
        const data = await activitiesAPI.getAll({ year: selectedYear });
        if (cancelled) return;
        let items = [];
        if (data && data.activities) items = data.activities;
        else if (Array.isArray(data)) items = data;
        const mapped = sortActivities(items.map(mapActivity));
        setAllData(mapped);
        setFilteredData(mapped);
        if (selectedYear === 2026) localStorage.setItem('hcd_activities_cache', JSON.stringify(items));
        setApiError(false);
      } catch (e) {
        if (cancelled) return;
        console.log('API not available:', e.message);
        setApiError(true);
      }
      if (cancelled) return;
      setDataLoaded(true);
    };
    loadFromAPI();
    return () => { cancelled = true; };
  }, [selectedYear]);

  useEffect(() => { document.body.setAttribute('data-theme', theme); localStorage.setItem('hcd-theme', theme); }, [theme]);

  const applyFilters = useCallback(() => {
    let data = allData.filter(item => {
      if (filters.function !== 'all') {
        const owners = item.owner.split('/').map(o => o.trim());
        if (!owners.includes(filters.function)) return false;
      }
      if (filters.category !== 'all' && item.category !== filters.category) return false;
      if (filters.status !== 'all' && item.status !== filters.status) return false;
      if (filters.month !== 'all') {
        if (quarters[filters.month]) {
          if (!item.dueDates.some(d => quarters[filters.month].includes(d))) return false;
        } else {
          if (!item.dueDates.includes(filters.month)) return false;
        }
      }
      if (searchQuery && !item.activity.toLowerCase().includes(searchQuery.toLowerCase())) return false;
      return true;
    });
    setFilteredData(data);
  }, [filters, searchQuery, allData]);

  useEffect(() => { applyFilters(); }, [applyFilters]);

  const resetFilters = () => { setFilters({ function:'all', category:'all', status:'all', month:'all' }); setSearchQuery(''); setActiveCard(null); };

  const filterByCard = (type) => {
    const base = { function:'all', category:'all', month:'all' };
    setSearchQuery('');
    if (type === 'total') { setFilters({ ...base, status:'all' }); setActiveCard('total'); }
    else if (type === 'upcoming') {
      setActiveCard('upcoming');
      const cm = months[new Date().getMonth()], nm = months[(new Date().getMonth()+1)%12];
      setFilteredData(allData.filter(i => i.dueDates.includes(cm) || i.dueDates.includes(nm)));
      return;
    } else { setFilters({ ...base, status: type }); setActiveCard(type); }
  };

  // Stats
  const total = filteredData.length;
  const completed = filteredData.filter(i => i.status === 'Completed' || i.status === 'Completed Early').length;
  const progress = filteredData.filter(i => i.status === 'Progressing').length;
  const delayed = filteredData.filter(i => i.status === 'Delayed').length;
  const onhold = filteredData.filter(i => i.status === 'On Hold').length;
  const cm = months[new Date().getMonth()], nm = months[(new Date().getMonth()+1)%12];
  const upcoming = filteredData.filter(i => i.dueDates.includes(cm) || i.dueDates.includes(nm)).length;

  const canExportPDF = user && ['admin','Admin','hr_director','HR Director','esmd','ceo'].includes(user.role);
  // Phase 2.5 RESTRUCTURE: year ADD / HIDE / UNHIDE / DELETE live in the Admin
  // panel now. The dashboard only switches + exports the visible years.

  // #04 (17b) view-layer helpers (read-only, presentation).
  const curMonth = months[new Date().getMonth()];                     // current-month highlight
  const tlMonths = tlQuarter === 'all' ? months : (quarters[tlQuarter] || months);
  const tlShown = (tlQuarter === 'all')
    ? filteredData.length
    : filteredData.filter(i => i.dueDates.some(d => tlMonths.includes(d))).length;
  const FN_CHIPS = [['OP','#22c55e'],['D&C','#3b82f6'],['T&A','#f59e0b'],['OD','#a855f7'],['Com&Bn','#ef4444'],['SBM','#06b6d4'],['ALL','#94a3b8']];
  const TL_QUARTERS = [['all','Year'],['Q1','Q1'],['Q2','Q2'],['Q3','Q3'],['Q4','Q4']];
  const M_LEGEND = [['Due','M','#F3C036','#371e54'],['Completed','✓','#22c55e','#fff'],['Delayed','!','#ef4444','#fff'],['Completed early','★','#8b5cf6','#fff']];

  // #04 (17a reskin) presentation maps — colored owner pills, status circles,
  // and month-cell squares. Read-only; derive from existing owner/status/
  // month_status. Dark-first.
  const SC17 = { Scheduled:'#3b82f6', Progressing:'#f59e0b', Completed:'#22c55e', Delayed:'#ef4444', 'On Hold':'#6b7280', Canceled:'#f97316', 'Completed Early':'#8b5cf6' };
  const SI17 = {
    Scheduled:'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z',
    Progressing:'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z',
    Completed:'M5 13l4 4L19 7',
    Delayed:'M12 8v4m0 4h.01',
    'On Hold':'M10 9v6m4-6v6',
    Canceled:'M6 18L18 6M6 6l12 12',
    'Completed Early':'M11.05 2.93c.3-.92 1.6-.92 1.9 0l1.52 4.67h4.91c.97 0 1.37 1.24.59 1.81l-3.97 2.89 1.52 4.67c.3.92-.76 1.69-1.54 1.12L12 15.2l-3.97 2.89c-.78.57-1.84-.2-1.54-1.12l1.52-4.67-3.97-2.89c-.78-.57-.38-1.81.59-1.81h4.91l1.51-4.67z',
  };
  const FN_COLOR = { OP:'#22c55e','D&C':'#3b82f6','T&A':'#f59e0b',OD:'#a855f7','Com&Bn':'#ef4444',SBM:'#06b6d4',ALL:'#94a3b8' };
  const hexA17 = (h,a) => { const n = parseInt(h.slice(1),16); return 'rgba('+(n>>16)+','+((n>>8)&255)+','+(n&255)+','+a+')'; };
  const ownerPill17 = (owner) => { const code = (owner||'').split('/')[0].trim(); const c = FN_COLOR[code] || '#94a3b8'; return { background: hexA17(c,0.2), color: c }; };
  const statusDot17 = (status) => { const c = SC17[status] || '#94a3b8'; return { background: hexA17(c,0.2), color: c }; };
  // Month-cell square content for a (item, month): null when not due.
  // Delegates the "is this month shown?" + status decision to the original
  // getMonthDisplay (unchanged source of truth), then dresses it as a 17a
  // square. Month visibility stays byte-identical to the current plan.
  const cell17 = (item, m) => {
    const d = getMonthDisplay(item, m);
    if (!d) return null;
    const s = (item.monthStatus && item.monthStatus[m]) || '';
    if (s === 'Completed' || (!s && item.status === 'Completed')) return { bg:'#22c55e', c:'#fff', t:'✓' };
    if (s === 'Delayed') return { bg:'#ef4444', c:'#fff', t:'!' };
    if (s === 'Completed Early' || (!s && item.status === 'Completed Early')) return { bg:'#8b5cf6', c:'#fff', t:'★' };
    return { bg:'#F3C036', c:'#371e54', t: d.letter || m.charAt(0) };
  };

  // Mobile: format due dates with status icons
  const getMobileDue = (item) => {
    if (!item.dueDates || item.dueDates.length === 0) return <span style={{color:'var(--text-light)',fontSize:11}}>TBD</span>;
    const ms = item.monthStatus || {};
    const short3 = {'January':'Jan','February':'Feb','March':'Mar','April':'Apr','May':'May','June':'Jun','July':'Jul','August':'Aug','September':'Sep','October':'Oct','November':'Nov','December':'Dec'};
    return (
      <div style={{display:'grid',gridTemplateColumns:'repeat(3, 1fr)',gap:'2px',maxWidth:110}}>
        {item.dueDates.map(m => {
          const s = ms[m] || '';
          let bg = '#F3C036', color = '#371E54', text = short3[m] || m.substring(0,3);
          if (s === 'Completed' || (!s && item.status === 'Completed')) { bg = '#22c55e'; color = '#fff'; text = '✓'; }
          else if (s === 'Delayed') { bg = '#ef4444'; color = '#fff'; text = '!'; }
          else if (s === 'Completed Early' || (!s && item.status === 'Completed Early')) { bg = '#8B5CF6'; color = '#fff'; text = '✓'; }
          return <span key={m} title={m} style={{display:'inline-flex',alignItems:'center',justifyContent:'center',height:18,borderRadius:3,fontSize:8,fontWeight:700,background:bg,color,padding:'0 2px'}}>{text}</span>;
        })}
      </div>
    );
  };

  // Cards view helpers
  const funcDefs = [
    { code:'OP', name:'Operations', cls:'op', icon:'🏢' },
    { code:'D&C', name:'Development & Career', cls:'dc', icon:'📚' },
    { code:'T&A', name:'Talent Acquisition', cls:'ta', icon:'👥' },
    { code:'OD', name:'Organization Design', cls:'od', icon:'🏗️' },
    { code:'Com&Bn', name:'Compensation & Benefits', cls:'cb', icon:'💰' },
    { code:'SBM', name:'Strategy Business Management', cls:'sbm', icon:'📊' }
  ];

  const getStatusColor = (s) => ({
    Scheduled:'var(--status-scheduled)', Progressing:'var(--status-progressing)',
    Completed:'var(--status-completed)', Delayed:'var(--status-delayed)',
    'On Hold':'var(--status-onhold)', Canceled:'var(--status-notcompleted)',
    'Completed Early':'var(--status-completedearly)'
  }[s] || 'var(--text-light)');

  if (!dataLoaded) {
    return (
      <div style={{minHeight:'100vh',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',background:'linear-gradient(135deg, #1a1028 0%, #2d1f42 30%, #3d2856 60%, #4a3265 100%)'}}>
        <div style={{width:40,height:40,border:'4px solid rgba(255,255,255,0.1)',borderTopColor:'#F3C036',borderRadius:'50%',animation:'spin 0.8s linear infinite'}}/>
        <p style={{color:'#A888BE',marginTop:16,fontSize:14}}>Loading activities...</p>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  if (dataLoaded && allData.length === 0 && apiError) {
    return (
      <div style={{minHeight:'100vh',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',background:'linear-gradient(135deg, #1a1028 0%, #2d1f42 30%, #3d2856 60%, #4a3265 100%)',padding:20}}>
        <div style={{fontSize:48,marginBottom:16}}>⚠️</div>
        <h2 style={{color:'#fff',fontSize:20,marginBottom:8}}>Unable to Connect</h2>
        <p style={{color:'#A888BE',fontSize:14,textAlign:'center',maxWidth:400,lineHeight:1.5}}>Could not load activities from the server. Please check your connection or try again.</p>
        <button onClick={() => window.location.reload()} style={{marginTop:20,padding:'10px 24px',background:'#F3C036',color:'#1a0e2e',border:'none',borderRadius:8,fontSize:14,fontWeight:600,cursor:'pointer'}}>Retry</button>
      </div>
    );
  }

  return (
    <div className="dashboard-container">
      {/* ===== HEADER ===== */}
      {/* Mobile-only compact header (17a mobile mock). Desktop header below is
          unchanged, just gated to !isMobile. Presentation only — reuses the same
          handlers (year switch, theme, exportToPDF, Admin nav, logout). */}
      {isMobile && (
        <div style={{position:'relative', background:'#1a1028', color:'#fff', borderRadius:16, padding:'14px 16px 16px', marginBottom:12, display:'flex', flexDirection:'column', gap:12}}>
          {/* Row 1: back · ANNUAL PLAN · avatar menu */}
          <div style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
            <button type="button" onClick={() => navigate('/hub')} aria-label="Back to Hub" style={{width:40,height:40,borderRadius:12,border:'1px solid rgba(255,255,255,0.16)',background:'transparent',color:'#fff',fontSize:20,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center'}}>‹</button>
            <span style={{fontSize:12,fontWeight:700,letterSpacing:'.12em',color:'rgba(255,255,255,0.6)'}}>ANNUAL PLAN</span>
            <div style={{position:'relative'}}>
              <button type="button" onClick={() => setMenuOpen(o => !o)} aria-label="Account menu" style={{width:40,height:40,borderRadius:12,background:'#F3C036',color:'#1a1028',fontWeight:800,fontSize:13,border:'none',cursor:'pointer'}}>
                {((user?.name || user?.email || 'U').trim().split(/\s+/).map(w => w[0]).slice(0,2).join('').toUpperCase()) || 'U'}
              </button>
              {menuOpen && (
                <div style={{position:'absolute',top:46,right:0,zIndex:30,minWidth:190,background:'#2d1f42',border:'1px solid rgba(255,255,255,0.14)',borderRadius:12,boxShadow:'0 12px 32px rgba(0,0,0,0.45)',padding:12,display:'flex',flexDirection:'column',gap:8}}>
                  <div style={{fontSize:13,fontWeight:700}}>{user?.name || user?.email || 'User'}</div>
                  {user?.role && <div style={{fontSize:11,color:'rgba(255,255,255,0.6)'}}>{user.role}</div>}
                  {canExportPDF && (
                    <button type="button" onClick={() => { setMenuOpen(false); navigate('/admin'); }} style={{marginTop:4,padding:'8px 12px',background:'rgba(255,255,255,0.06)',border:'1px solid rgba(255,255,255,0.18)',borderRadius:8,color:'#fff',fontSize:13,fontWeight:600,cursor:'pointer',fontFamily:'inherit',textAlign:'left'}}>Admin</button>
                  )}
                  <button type="button" onClick={() => { localStorage.removeItem('hcd_token'); localStorage.removeItem('hcd_user'); localStorage.removeItem('hcd_permissions'); if(onLogout) onLogout(); navigate('/login'); }} style={{padding:'8px 12px',background:'rgba(239,68,68,0.12)',border:'1px solid rgba(239,68,68,0.35)',borderRadius:8,color:'#fca5a5',fontSize:13,fontWeight:600,cursor:'pointer',fontFamily:'inherit',textAlign:'left'}}>Logout</button>
                </div>
              )}
            </div>
          </div>
          {/* Row 2: brand · theme toggle · Export PDF */}
          <div style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
            <div style={{display:'flex', flexDirection:'column', gap:1}}>
              <span style={{fontSize:15,fontWeight:600}}>Abdul Latif Jameel</span>
              <span style={{fontSize:10,fontWeight:600,letterSpacing:'.16em',color:'rgba(255,255,255,0.55)'}}>FINANCE</span>
            </div>
            <div style={{display:'flex', alignItems:'center', gap:8}}>
              <button type="button" onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme" style={{width:40,height:40,borderRadius:12,background:'rgba(255,255,255,0.08)',border:'1px solid rgba(255,255,255,0.16)',color:'#fff',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center'}}>
                <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d={theme === 'dark' ? 'M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z' : 'M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z'}/></svg>
              </button>
              {canExportPDF && (
                <button type="button" onClick={() => exportToPDF(filters.month, allData, selectedYear)} aria-label="Export PDF" title="Export PDF" style={{width:40,height:40,borderRadius:12,background:'rgba(243,192,54,0.22)',border:'1px solid rgba(243,192,54,0.6)',color:'#F3C036',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center'}}>
                  <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M12 10v6m0 0l-3-3m3 3l3-3M17 21H7a2 2 0 01-2-2V5a2 2 0 012-2h5.6L19 9.4V19a2 2 0 01-2 2z"/></svg>
                </button>
              )}
            </div>
          </div>
          {/* Row 3: year title + activity count, then year switch (multi-year live) */}
          <div style={{display:'flex', alignItems:'baseline', justifyContent:'space-between', gap:10}}>
            <span style={{fontSize:24,fontWeight:700,letterSpacing:'-0.4px'}}>{selectedYear} Plan</span>
            <span style={{fontSize:12,color:'#F3C036',fontWeight:700,whiteSpace:'nowrap'}}>{allData.length} activities</span>
          </div>
          <div style={{display:'flex', alignItems:'center', gap:6, flexWrap:'wrap'}}>
            {years.map((y) => {
              const sel = y === selectedYear;
              return (
                <button key={y} type="button" onClick={() => setSelectedYear(y)} title={String(y)}
                  style={{padding:'4px 12px',borderRadius:7,cursor:'pointer',fontFamily:'Inter, sans-serif',fontSize:12,fontWeight:700,
                    background: sel ? '#F3C036' : 'rgba(255,255,255,0.05)', color: sel ? '#1a1028' : 'rgba(255,255,255,0.6)',
                    border: sel ? '1px solid #F3C036' : '1px solid rgba(255,255,255,0.12)'}}>{y}</button>
              );
            })}
          </div>
        </div>
      )}
      {!isMobile && (
      <header className="header">
        <div className="header-left">
          <div className="header-logo">
            <svg viewBox="0 0 180 50" fill="currentColor">
              <text x="0" y="28" fontFamily="Inter, sans-serif" fontSize="18" fontWeight="600">Abdul Latif Jameel</text>
              <text x="0" y="44" fontFamily="Inter, sans-serif" fontSize="12" fontWeight="500" fill="var(--text-light)">FINANCE</text>
            </svg>
          </div>
          <div className="header-divider" />
          <div className="header-title">
            <h1>HCD Annual Plan {selectedYear}</h1>
            {/* Phase 2.5 RESTRUCTURE: view-only year tabs (switch + export). All
                year management is in Admin → Activities now. Everyone sees the
                VISIBLE years. */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
              {years.map((y) => {
                const sel = y === selectedYear;
                return (
                  <button
                    key={y} type="button" onClick={() => setSelectedYear(y)} title={String(y)}
                    style={{
                      padding: '5px 13px', borderRadius: 7, cursor: 'pointer', fontFamily: 'Inter, sans-serif',
                      fontSize: 12.5, fontWeight: 700,
                      background: sel ? 'var(--gold, #F3C036)' : 'rgba(255,255,255,0.05)',
                      color: sel ? '#1a1028' : 'var(--text-light, rgba(255,255,255,0.6))',
                      border: sel ? '1px solid var(--gold, #F3C036)' : '1px solid rgba(255,255,255,0.12)',
                    }}
                  >{y}</button>
                );
              })}
            </div>
          </div>
        </div>
        <div className="header-right">
          {canExportPDF && (
            <button className="btn-theme" onClick={() => navigate('/admin')} style={{fontSize:'13px',width:'auto',padding:'0 16px',gap:'6px',display:'flex',alignItems:'center'}}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z"/></svg>
              Admin
            </button>
          )}
          <button className="btn-theme" onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? '🌙' : '☀️'}
          </button>
          {canExportPDF && (
            <button className="btn-export" onClick={() => exportToPDF(filters.month, allData, selectedYear)}>
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              Export PDF
            </button>
          )}
          <div style={{display:'flex',alignItems:'center',gap:'8px',marginLeft:'8px',paddingLeft:'16px',borderLeft:'1px solid var(--border-color)'}}>
            <span style={{color:'var(--text-secondary)',fontSize:'13px',fontWeight:500}}>{user?.name || user?.email || 'User'}</span>
            <button onClick={() => { localStorage.removeItem('hcd_token'); localStorage.removeItem('hcd_user'); localStorage.removeItem('hcd_permissions'); if(onLogout) onLogout(); navigate('/login'); }} style={{padding:'8px 16px',background:'rgba(239,68,68,0.1)',border:'1px solid rgba(239,68,68,0.3)',borderRadius:'8px',color:'#ef4444',fontFamily:'Inter,sans-serif',fontSize:'13px',fontWeight:600,cursor:'pointer',transition:'all 0.15s ease'}}>Logout</button>
          </div>
        </div>
      </header>
      )}

      {/* ===== FILTERS ===== */}
      {isMobile && (
        <button onClick={() => setCollapsedCats(prev => ({...prev, _filters: !prev._filters}))} style={{width:'100%',padding:'12px',background:'var(--glass-bg)',border:'1px solid var(--glass-border)',borderRadius:14,color:'var(--text-primary)',fontSize:14,fontWeight:600,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:collapsedCats._filters ? 0 : 8}}>
          <span>Filters</span>
          <span style={{transition:'transform 0.3s',transform:collapsedCats._filters?'rotate(-90deg)':'rotate(0)'}}>▼</span>
        </button>
      )}
      <div className="filters-bar" style={isMobile && collapsedCats._filters ? {display:'none'} : {}}>
        <select className="filter-select" value={filters.function} onChange={e => setFilters(f => ({...f, function: e.target.value}))}>
          <option value="all">All Functions</option>
          <option value="OP">Operations (OP)</option>
          <option value="D&C">Development &amp; Career (D&amp;C)</option>
          <option value="T&A">Talent Acquisition (T&amp;A)</option>
          <option value="OD">Organization Design (OD)</option>
          <option value="Com&Bn">Compensation &amp; Benefits (Com&amp;Bn)</option>
          <option value="SBM">Strategy Business Management (SBM)</option>
          <option value="ALL">Cross-Functional (ALL)</option>
        </select>
        <select className="filter-select" value={filters.category} onChange={e => setFilters(f => ({...f, category: e.target.value}))}>
          <option value="all">All Categories</option>
          <option value="Activities/Programs/Projects">Activities/Programs/Projects</option>
          <option value="Maintenance Projects">Maintenance Projects</option>
          <option value="Reports">Reports</option>
        </select>
        <select className="filter-select" value={filters.status} onChange={e => setFilters(f => ({...f, status: e.target.value}))}>
          <option value="all">All Status</option>
          <option value="Scheduled">Scheduled</option><option value="Progressing">Progressing</option>
          <option value="Completed">Completed</option><option value="Delayed">Delayed</option>
          <option value="On Hold">On Hold</option><option value="Canceled">Canceled</option>
          <option value="Completed Early">Completed Early</option>
        </select>
        <select className="filter-select" value={filters.month} onChange={e => setFilters(f => ({...f, month: e.target.value}))}>
          <option value="all">All Year {selectedYear}</option>
          <option value="Q1">Q1 (Jan-Mar)</option><option value="Q2">Q2 (Apr-Jun)</option>
          <option value="Q3">Q3 (Jul-Sep)</option><option value="Q4">Q4 (Oct-Dec)</option>
          {months.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
        <button className="filter-reset" onClick={resetFilters} title="Reset Filters">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>
          </svg>
        </button>
      </div>

      {/* ===== SUMMARY CARDS ===== */}
      {/* #04 (17a): desktop keeps all 6; mobile shows 4 (Total, In Progress,
          Completed, Delayed) per the 17a mobile layout. Same onClick/filter. */}
      {/* #04 (17a) mobile: compact 2×2 glass cards (desktop .summary-cards CSS is
          untouched — the grid override + inline cards apply only when isMobile). */}
      <div className="summary-cards" style={isMobile ? {display:'grid',gridTemplateColumns:'repeat(2,1fr)',gap:8} : undefined}>
        {(() => { const _cards = [
          { key:'total', cls:'card-total', val:total, label:'Total Activities', icon:<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/> },
          { key:'Completed', cls:'card-completed', val:completed, label:'Completed', icon:<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/> },
          { key:'Progressing', cls:'card-progress', val:progress, label:'In Progress', icon:<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 10V3L4 14h7v7l9-11h-7z"/> },
          { key:'Delayed', cls:'card-delayed', val:delayed, label:'Delayed', icon:<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/> },
          { key:'upcoming', cls:'card-upcoming', val:upcoming, label:'Upcoming (30 days)', icon:<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/> },
          { key:'On Hold', cls:'card-onhold', val:onhold, label:'On Hold', icon:<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 9v6m4-6v6m7-3a9 9 0 11-18 0 9 9 0 0118 0z"/> },
        ]; return isMobile ? [_cards[0], _cards[2], _cards[1], _cards[3]] : _cards; })().map(c => {
          if (isMobile) {
            const col = ({ total:'#a855f7', Progressing:'#f59e0b', Completed:'#22c55e', Delayed:'#ef4444' })[c.key] || '#a855f7';
            const on = activeCard === c.key;
            return (
              <div key={c.key} onClick={() => filterByCard(c.key)} style={{display:'flex',flexDirection:'column',gap:6,padding:12,borderRadius:14,cursor:'pointer',background:on?'rgba(255,255,255,0.1)':'rgba(255,255,255,0.06)',border:on?`1px solid ${col}`:'1px solid rgba(255,255,255,0.12)'}}>
                <div style={{display:'flex',alignItems:'center',justifyContent:'space-between'}}>
                  <div style={{width:26,height:26,borderRadius:8,background:hexA17(col,0.2),display:'flex',alignItems:'center',justifyContent:'center'}}>
                    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" fill="none" viewBox="0 0 24 24" stroke={col}>{c.icon}</svg>
                  </div>
                  <span style={{fontSize:20,fontWeight:800}}>{c.val}</span>
                </div>
                <span style={{fontSize:10.5,color:'var(--text-light,rgba(255,255,255,0.6))'}}>{c.label}</span>
              </div>
            );
          }
          return (
            <div key={c.key} className={`summary-card ${c.cls} ${activeCard===c.key?'active':''}`} onClick={()=>filterByCard(c.key)}>
              <div className="card-icon"><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor">{c.icon}</svg></div>
              <div className="card-value">{c.val}</div>
              <div className="card-label">{c.label}</div>
            </div>
          );
        })}
      </div>

      {/* ===== STATUS LEGEND ===== (desktop only; hidden on mobile per 17a) */}
      {!isMobile && (
      <div className="status-legend">
        {Object.entries(statusIcons).map(([s, icon]) => (
          <div key={s} className="legend-item"><span className="legend-icon">{icon}</span><span>{s}</span></div>
        ))}
      </div>
      )}

      {/* ===== VIEW SECTION ===== */}
      <div className="view-section">
        <div className="view-header">
          <div className="view-toggle">
            {/* #06 Part B: show only Timeline + Dashboard. The Table / Cards /
                Charts buttons are removed from the toggle, but their panels below
                stay in place and dormant (Rule 2 add-only). Reversible — widen the
                .filter() back to re-expose them. 'dashboard' is the new 5th view. */}
            {[{v:'timeline',label:'Timeline',d:'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z'},
              {v:'table',label:'Table',d:'M3 10h18M3 14h18m-9-4v8m-7 0h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z'},
              {v:'cards',label:'Cards',d:'M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z'},
              {v:'charts',label:'Charts',d:'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z'},
              {v:'dashboard',label:'Dashboard',d:'M4 4h7v7H4V4zm9 0h7v4h-7V4zm0 6h7v10h-7V10zM4 13h7v7H4v-7z'}
            ].filter(({v}) => v === 'timeline' || v === 'dashboard').map(({v,label,d}) => (
              <button key={v} className={`view-btn ${currentView===v?'active':''}`} onClick={()=>setCurrentView(v)}>
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d={d}/></svg>
                {label}
              </button>
            ))}
          </div>
          <div className="search-box">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
            <input type="text" placeholder="Search activities..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
          </div>
        </div>

        <div className="view-content">
          {/* TIMELINE VIEW */}
          <div className={`view-panel ${currentView==='timeline'?'active':''}`}>
            <div className="timeline-container">
              {/* #04 (17a reskin) Timeline toolbar — quarter lens + function
                  chips + month legend, dressed in 17a glass (no 17b box).
                  View-layer only; quarter chips drive the client-side column
                  lens, function chips drive the EXISTING function filter.
                  Desktop only — mobile keeps its toolbar. */}
              {!isMobile && (
                <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',padding:'12px 14px',marginBottom:14,borderRadius:16,background:'rgba(255,255,255,0.06)',border:'1px solid rgba(255,255,255,0.14)'}}>
                  <div style={{display:'inline-flex',padding:3,gap:2,borderRadius:999,background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.12)'}}>
                    {TL_QUARTERS.map(([val,label]) => {
                      const on = tlQuarter === val;
                      return (
                        <button key={val} type="button" onClick={() => setTlQuarter(val)}
                          style={{padding:'7px 16px',borderRadius:999,cursor:'pointer',fontFamily:'Inter,sans-serif',fontSize:13,fontWeight:on?700:600,
                            background:on?'rgba(243,192,54,0.24)':'transparent',color:on?'var(--text,#fff)':'var(--text-light,rgba(255,255,255,0.6))',
                            border:on?'1px solid rgba(243,192,54,0.6)':'1px solid transparent'}}>{label}</button>
                      );
                    })}
                  </div>
                  <div style={{display:'flex',gap:6,flexWrap:'wrap',flex:1}}>
                    {FN_CHIPS.map(([code,color]) => {
                      const on = filters.function === code;
                      return (
                        <button key={code} type="button"
                          onClick={() => setFilters(f => ({...f, function: f.function === code ? 'all' : code}))}
                          style={{height:34,padding:'0 12px',borderRadius:999,cursor:'pointer',fontFamily:'Inter,sans-serif',fontSize:12,fontWeight:700,display:'inline-flex',alignItems:'center',gap:6,
                            background:on?`${color}33`:'transparent',color:on?'var(--text,#fff)':'var(--text-light,rgba(255,255,255,0.6))',
                            border:on?`1px solid ${color}`:'1px solid rgba(255,255,255,0.12)'}}>
                          <span style={{width:7,height:7,borderRadius:'50%',background:color}} />{code}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{display:'flex',alignItems:'center',gap:14,fontSize:11.5,color:'var(--text-light)'}}>
                    <span style={{fontWeight:700,color:'var(--text,#fff)'}}>Months:</span>
                    {M_LEGEND.map(([label,t,bg,c]) => (
                      <span key={label} style={{display:'flex',alignItems:'center',gap:6}}>
                        <span style={{width:18,height:18,borderRadius:5,background:bg,color:c,fontSize:9.5,fontWeight:800,display:'flex',alignItems:'center',justifyContent:'center'}}>{t}</span>{label}
                      </span>
                    ))}
                    <span style={{marginLeft:4}}>Showing {tlShown} of {allData.length} · current month highlighted</span>
                  </div>
                </div>
              )}
              {['Activities/Programs/Projects','Maintenance Projects','Reports'].map(cat => {
                const items = filteredData.filter(i => i.category === cat);
                if (!items.length) return null;

                {/* MOBILE: Card-based layout */}
                if (isMobile) {
                  const isCollapsed = collapsedCats[cat];
                  return (
                    <div key={cat} className="category-section">
                      <div className="category-header" onClick={() => setCollapsedCats(prev => ({...prev, [cat]: !prev[cat]}))} style={{cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'space-between'}}>
                        <div style={{display:'flex',alignItems:'center',gap:8}}><h3>{cat}</h3><span className="category-count">{items.length} items</span></div>
                        <span style={{fontSize:18,color:'var(--text-light)',transition:'transform 0.3s',transform:isCollapsed?'rotate(-90deg)':'rotate(0)'}}> ▼</span>
                      </div>
                      {!isCollapsed && (
                        <div style={{display:'flex',flexDirection:'column',gap:8,marginTop:8}}>
                          {items.map((item, idx) => {
                            const ms = item.monthStatus || {};
                            const short3 = {'January':'Jan','February':'Feb','March':'Mar','April':'Apr','May':'May','June':'Jun','July':'Jul','August':'Aug','September':'Sep','October':'Oct','November':'Nov','December':'Dec'};
                            return (
                              <div key={item.id} style={{background:'var(--glass-bg)',border:'1px solid var(--glass-border)',borderRadius:14,padding:'12px 14px'}}>
                                <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:8}}>
                                  <div style={{flex:1}}>
                                    <div style={{fontSize:13,fontWeight:600,color:'var(--text)',lineHeight:1.3}}>{idx+1}. {item.activity}</div>
                                    <div style={{display:'flex',alignItems:'center',gap:8,marginTop:6}}>
                                      {/* #04 (17a) mobile: colored owner pill — same helper as desktop */}
                                      <span style={{display:'inline-block',padding:'3px 9px',borderRadius:20,fontSize:10,fontWeight:700,textTransform:'uppercase',whiteSpace:'nowrap',...ownerPill17(item.owner)}}>{item.owner}</span>
                                      <span style={{fontSize:11,color:'var(--text-light)'}}>{item.status}</span>
                                    </div>
                                  </div>
                                  {/* #04 (17a) mobile: round status icon — same statusDot17 + SI17 as desktop */}
                                  <span title={item.status} style={{display:'inline-flex',width:26,height:26,borderRadius:'50%',alignItems:'center',justifyContent:'center',flexShrink:0,...statusDot17(item.status)}}>
                                    <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.4"><path strokeLinecap="round" strokeLinejoin="round" d={SI17[item.status]||''}/></svg>
                                  </span>
                                </div>
                                {item.dueDates && item.dueDates.length > 0 && (
                                  <div style={{display:'flex',flexWrap:'wrap',gap:3,marginTop:8}}>
                                    {item.dueDates.map(m => {
                                      const s = ms[m] || '';
                                      let bg = '#F3C036', clr = '#371E54', text = short3[m] || m.substring(0,3);
                                      if (s === 'Completed' || (!s && item.status === 'Completed')) { bg = '#22c55e'; clr = '#fff'; text = '✓ ' + (short3[m]||m.substring(0,3)); }
                                      else if (s === 'Delayed') { bg = '#ef4444'; clr = '#fff'; text = '! ' + (short3[m]||m.substring(0,3)); }
                                      else if (s === 'Completed Early' || (!s && item.status === 'Completed Early')) { bg = '#8B5CF6'; clr = '#fff'; text = '✓ ' + (short3[m]||m.substring(0,3)); }
                                      return <span key={m} style={{display:'inline-flex',alignItems:'center',justifyContent:'center',height:22,borderRadius:5,fontSize:10,fontWeight:600,background:bg,color:clr,padding:'0 8px'}}>{text}</span>;
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                }

                {/* DESKTOP: #04 (17a reskin) — plum category header pill
                    (collapsible, with the 17b progress extra) + a 17a-styled
                    table (colored owner pills, status circles, month squares),
                    quarter lens + current-month highlight. No 17b card wrapper.
                    tlQuarter defaults to 'all' → all 12 months + every activity,
                    so the 2026 plan is byte-identical by default. */}
                const vis = tlQuarter === 'all'
                  ? items
                  : items.filter(i => i.dueDates.some(d => tlMonths.includes(d)));
                if (!vis.length) return null;
                const doneN = vis.filter(i => i.status === 'Completed' || i.status === 'Completed Early').length;
                const pct = vis.length ? Math.round((doneN / vis.length) * 100) : 0;
                const catOpen = !collapsedCats[cat];
                const thBase = { padding:'0 6px', height:38, fontSize:11, fontWeight:700, letterSpacing:'0.04em', textTransform:'uppercase', color:'var(--text-light,rgba(255,255,255,0.6))', background:'rgba(255,255,255,0.05)', borderBottom:'2px solid rgba(255,255,255,0.1)' };
                const tdBase = { height:42, fontSize:13, borderBottom:'1px solid rgba(255,255,255,0.06)', padding:'0 6px' };
                return (
                  <div key={cat} className="category-section" style={{marginBottom:16,display:'flex',flexDirection:'column',gap:10}}>
                    {/* 17a category header pill (clickable → collapse) */}
                    <div onClick={() => setCollapsedCats(prev => ({...prev, [cat]: !prev[cat]}))}
                      style={{display:'flex',alignItems:'center',gap:12,padding:'14px 20px',borderRadius:14,cursor:'pointer',background:'#1a1028',border:'1px solid rgba(255,255,255,0.10)',boxShadow:'inset 0 1px 0 rgba(255,255,255,0.12)',color:'#fff'}}>
                      <span style={{fontSize:11,color:'rgba(255,255,255,0.5)',transition:'transform 0.3s',transform:catOpen?'rotate(0)':'rotate(-90deg)'}}>▼</span>
                      <span style={{fontSize:15,fontWeight:600}}>{cat}</span>
                      <span style={{padding:'2px 10px',borderRadius:20,background:'rgba(255,255,255,0.12)',border:'1px solid rgba(255,255,255,0.10)',fontSize:12,fontWeight:600}}>{vis.length} items</span>
                      <div style={{marginLeft:'auto',display:'flex',alignItems:'center',gap:10,fontSize:11.5,color:'rgba(255,255,255,0.7)'}}>
                        <span>{doneN} done</span>
                        <div style={{width:120,height:6,borderRadius:3,background:'rgba(255,255,255,0.15)',overflow:'hidden'}}>
                          <div style={{height:'100%',width:`${pct}%`,background:'#22c55e'}} />
                        </div>
                      </div>
                    </div>
                    {catOpen && (
                    <div style={{borderRadius:12,overflowX:'auto',border:'1px solid rgba(255,255,255,0.1)',background:'var(--card-bg,rgba(255,255,255,0.03))'}}>
                    <table style={{width:'100%',borderCollapse:'collapse',tableLayout:'fixed',minWidth:1000}}>
                      <thead><tr>
                        <th style={{...thBase, width:40, textAlign:'left'}}>#</th>
                        <th style={{...thBase, textAlign:'left', width:300}}>Activity</th>
                        <th style={{...thBase, width:110, textAlign:'center'}}>Owner</th>
                        <th style={{...thBase, width:64, textAlign:'center'}}>Status</th>
                        {tlMonths.map(m=><th key={m} style={{...thBase, textAlign:'center', ...(m===curMonth?{background:'rgba(243,192,54,0.14)',color:'#F3C036'}:{})}}>{m}</th>)}
                      </tr></thead>
                      <tbody>
                        {vis.map((item, idx) => (
                          <tr key={item.id}>
                            <td style={{...tdBase, color:'var(--text-light,rgba(255,255,255,0.45))'}}>{idx+1}</td>
                            <td title={item.activity} style={{...tdBase, fontWeight:600, color:'var(--text,#fff)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis'}}>{item.activity}</td>
                            <td style={{...tdBase, textAlign:'center'}}>
                              <span style={{display:'inline-block',padding:'4px 10px',borderRadius:20,fontSize:11,fontWeight:700,textTransform:'uppercase',whiteSpace:'nowrap',...ownerPill17(item.owner)}}>{item.owner}</span>
                            </td>
                            <td style={{...tdBase, textAlign:'center'}}>
                              <span title={item.status} style={{display:'inline-flex',width:28,height:28,borderRadius:'50%',alignItems:'center',justifyContent:'center',...statusDot17(item.status)}}>
                                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.4"><path strokeLinecap="round" strokeLinejoin="round" d={SI17[item.status]||''}/></svg>
                              </span>
                            </td>
                            {tlMonths.map(m => {
                              const c = cell17(item, m);
                              const hl = m===curMonth ? {background:'rgba(243,192,54,0.06)'} : {};
                              return (
                                <td key={m} style={{...tdBase, textAlign:'center', ...hl}}>
                                  {c ? <span style={{display:'inline-flex',width:24,height:24,borderRadius:6,alignItems:'center',justifyContent:'center',fontSize:10.5,fontWeight:800,background:c.bg,color:c.c}}>{c.t}</span> : null}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                    )}
                  </div>
                );
              })}
              {filteredData.length === 0 && <div className="empty-state"><p>No activities found matching your filters.</p></div>}
            </div>
          </div>

          {/* TABLE VIEW */}
          <div className={`view-panel ${currentView==='table'?'active':''}`}>
            <div className="table-view-container">
              <table className="data-table">
                <thead><tr>
                  <th>#</th><th>Activity</th><th>Owner</th><th>Category</th><th>Status</th><th>Due Dates</th>
                </tr></thead>
                <tbody>
                  {filteredData.map((item, idx) => (
                    <tr key={item.id}>
                      <td>{idx+1}</td>
                      <td className="activity-name">{item.activity}</td>
                      <td><span className={`owner-badge owner-${ownerClassMap[item.owner]||'all'}`}>{item.owner}</span></td>
                      <td>{item.category}</td>
                      <td><span className={`status-icon status-${item.status.toLowerCase().replace(' ','')}`}>{statusIcons[item.status]}</span> {item.status}</td>
                      <td><div className="due-dates">{item.dueDates.length>0?item.dueDates.map(d=><span key={d} className="due-date-tag">{d}</span>):<span className="due-date-tag">TBD</span>}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* CARDS VIEW */}
          <div className={`view-panel ${currentView==='cards'?'active':''}`}>
            <div className="cards-grid">
              {funcDefs.map(func => {
                const fItems = filteredData.filter(i => i.owner.split('/').map(o=>o.trim()).includes(func.code))
                  .sort((a,b) => { const ai=a.dueDates.length>0?months.indexOf(a.dueDates[0]):99; const bi=b.dueDates.length>0?months.indexOf(b.dueDates[0]):99; return ai-bi; });
                const t=fItems.length, c=fItems.filter(i=>i.status==='Completed'||i.status==='Completed Early').length;
                const dl=fItems.filter(i=>i.status==='Delayed').length, pp=t>0?Math.round((c/t)*100):0;
                return (
                  <div key={func.code} className={`function-card function-${func.cls}`}>
                    <div className="function-card-header"><h3>{func.icon} {func.name}</h3><p>{func.code}</p></div>
                    <div className="function-stats">
                      <div className="function-stat"><div className="function-stat-value">{t}</div><div className="function-stat-label">Total</div></div>
                      <div className="function-stat"><div className="function-stat-value stat-done">{c}</div><div className="function-stat-label">Done</div></div>
                      <div className="function-stat"><div className="function-stat-value stat-delayed">{dl}</div><div className="function-stat-label">Delayed</div></div>
                    </div>
                    <div className="function-progress">
                      <div className="function-progress-bar"><div className="function-progress-fill" style={{width:`${pp}%`}}/></div>
                      <div className="function-progress-text"><span>Progress</span><span><strong>{pp}%</strong> Complete</span></div>
                    </div>
                    <div className="function-items">
                      {fItems.length>0 ? fItems.slice(0,6).map(item => (
                        <div key={item.id} className="function-item">
                          <div className="function-item-status" style={{background:getStatusColor(item.status),'--item-status-color':getStatusColor(item.status)}}/>
                          <div className="function-item-name" title={item.activity}>{item.activity}</div>
                          <div className={`function-item-date ${item.dueDates.length===0?'tbd':''}`}>{item.dueDates.length>0?item.dueDates[0]:'TBD'}</div>
                        </div>
                      )) : <div className="function-empty"><div className="function-empty-icon">📭</div><p>No activities match your filters</p></div>}
                      {fItems.length>6 && <div className="function-more">+{fItems.length-6} more activities</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          {/* CHARTS VIEW */}
          <div className={`view-panel ${currentView==='charts'?'active':''}`}>
            {currentView==='charts' && (() => {
              const fullMonths = ['January','February','March','April','May','June','July','August','September','October','November','December'];
              const funcNames = ['OP','D&C','T&A','OD','Com&Bn','SBM'];
              const funcColors = ['#22c55e','#3b82f6','#f59e0b','#a855f7','#ef4444','#06b6d4'];
              const getMS = (item, m, mi) => { const ms = item.monthStatus||{}; return ms[fullMonths[mi]]||ms[m]||''; };

              // Monthly trend
              const mData = months.map((m,mi) => {
                let c=0,d=0,e=0,s=0;
                filteredData.forEach(item => {
                  if (!item.dueDates?.includes(m)) return;
                  const st=getMS(item,m,mi);
                  if (st==='Completed') c++; else if (st==='Delayed') d++; else if (st==='Completed Early') e++; else s++;
                });
                return {c,d,e,s};
              });

              // Function comparison
              const fData = funcNames.map(fn => {
                let due=0,comp=0,del=0,sch=0;
                filteredData.filter(i=>i.owner.split('/').map(o=>o.trim()).includes(fn)).forEach(item => {
                  (item.dueDates||[]).forEach(m => {
                    const mi=months.indexOf(m); if(mi<0) return; due++;
                    const st=getMS(item,m,mi);
                    if(st==='Completed'||st==='Completed Early') comp++; else if(st==='Delayed') del++; else sch++;
                  });
                });
                return {due,comp,del,sch};
              });

              // Monthly by function (completions)
              const fMComp = funcNames.map(fn => months.map((m,mi) => {
                let c=0;
                filteredData.forEach(item => {
                  if(!item.owner.split('/').map(o=>o.trim()).includes(fn)) return;
                  if(!item.dueDates?.includes(m)) return;
                  const st=getMS(item,m,mi); if(st==='Completed'||st==='Completed Early') c++;
                });
                return c;
              }));

              // Monthly by function (delays)
              const fMDel = funcNames.map(fn => months.map((m,mi) => {
                let c=0;
                filteredData.forEach(item => {
                  if(!item.owner.split('/').map(o=>o.trim()).includes(fn)) return;
                  if(!item.dueDates?.includes(m)) return;
                  if(getMS(item,m,mi)==='Delayed') c++;
                });
                return c;
              }));

              const box = {background:'var(--glass-bg)',border:'1px solid var(--glass-border)',borderRadius:16,padding:isMobile?'16px':'28px',marginBottom:24,boxShadow:'0 4px 24px rgba(0,0,0,0.2)'};
              const ttl = {color:'var(--text)',fontSize:17,fontWeight:700,marginBottom:4,display:'flex',alignItems:'center',gap:8};
              const sub = {color:'var(--text-light)',fontSize:12,marginBottom:16};

              // Simple bar renderer
              const BarGroup = ({data, labels, colors, legendLabels, stacked}) => {
                const maxVal = stacked
                  ? Math.max(...labels.map((_,i) => data.reduce((sum,series) => sum + series[i], 0)), 1)
                  : Math.max(...data.flat(), 1);
                return (
                  <div>
                    <div style={{display:'flex',flexWrap:'wrap',gap:12,marginBottom:12}}>
                      {legendLabels.map((l,i) => (
                        <div key={l} style={{display:'flex',alignItems:'center',gap:6,fontSize:12,color:'var(--text-light)'}}>
                          <div style={{width:12,height:12,borderRadius:3,background:colors[i]}}/>
                          {l}
                        </div>
                      ))}
                    </div>
                    <div style={{display:'flex',alignItems:stacked?'flex-end':'flex-end',gap:isMobile?2:4,height:isMobile?200:280,paddingBottom:30,position:'relative'}}>
                      {labels.map((label,i) => {
                        if (stacked) {
                          const total = data.reduce((sum,series) => sum+series[i], 0);
                          return (
                            <div key={label} style={{flex:1,display:'flex',flexDirection:'column',alignItems:'center',height:'100%',justifyContent:'flex-end',position:'relative'}}>
                              <div style={{width:'70%',display:'flex',flexDirection:'column-reverse',borderRadius:'6px 6px 0 0',overflow:'hidden'}}>
                                {data.map((series,si) => {
                                  const h = total>0 ? (series[i]/maxVal)*100 : 0;
                                  return <div key={si} style={{height:`${h}%`,minHeight:series[i]>0?3:0,background:colors[si],transition:'height 0.6s ease'}} title={`${legendLabels[si]}: ${series[i]}`}/>;
                                })}
                              </div>
                              <div style={{fontSize:isMobile?9:11,color:'var(--text-light)',marginTop:6,textAlign:'center'}}>{label}</div>
                            </div>
                          );
                        } else {
                          return (
                            <div key={label} style={{flex:1,display:'flex',flexDirection:'column',alignItems:'center',height:'100%',justifyContent:'flex-end'}}>
                              <div style={{display:'flex',gap:1,alignItems:'flex-end',width:'90%',height:'100%',justifyContent:'center'}}>
                                {data.map((series,si) => {
                                  const h = (series[i]/maxVal)*100;
                                  return <div key={si} style={{flex:1,height:`${h}%`,minHeight:series[i]>0?3:0,background:colors[si],borderRadius:'4px 4px 0 0',transition:'height 0.6s ease'}} title={`${legendLabels[si]}: ${series[i]}`}/>;
                                })}
                              </div>
                              <div style={{fontSize:isMobile?9:11,color:'var(--text-light)',marginTop:6,textAlign:'center'}}>{label}</div>
                            </div>
                          );
                        }
                      })}
                    </div>
                  </div>
                );
              };

              // Line chart renderer
              const LineChartComp = ({datasets, labels, colors, legendLabels}) => {
                const allVals = datasets.flat();
                const maxVal = Math.max(...allVals, 1);
                const h = isMobile ? 200 : 280;
                const w = 100; // percentage
                const points = datasets.map(data => data.map((v,i) => ({
                  x: (i/(labels.length-1))*100,
                  y: 100 - (v/maxVal)*85
                })));
                return (
                  <div>
                    <div style={{display:'flex',flexWrap:'wrap',gap:12,marginBottom:12}}>
                      {legendLabels.map((l,i) => (
                        <div key={l} style={{display:'flex',alignItems:'center',gap:6,fontSize:12,color:'var(--text-light)'}}>
                          <div style={{width:12,height:3,borderRadius:2,background:colors[i]}}/>
                          {l}
                        </div>
                      ))}
                    </div>
                    <div style={{position:'relative',height:h,marginBottom:30}}>
                      <svg viewBox={`0 0 100 100`} preserveAspectRatio="none" style={{width:'100%',height:'100%'}}>
                        {[0,25,50,75,100].map(y => (
                          <line key={y} x1="0" y1={100-y*0.85} x2="100" y2={100-y*0.85} stroke="rgba(255,255,255,0.06)" strokeWidth="0.3"/>
                        ))}
                        {points.map((pts,si) => (
                          <g key={si}>
                            <defs>
                              <linearGradient id={`grad${si}`} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={colors[si]} stopOpacity="0.3"/>
                                <stop offset="100%" stopColor={colors[si]} stopOpacity="0.02"/>
                              </linearGradient>
                            </defs>
                            <path d={`M${pts.map(p=>`${p.x},${p.y}`).join(' L')} L${pts[pts.length-1].x},100 L${pts[0].x},100 Z`} fill={`url(#grad${si})`}/>
                            <polyline points={pts.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke={colors[si]} strokeWidth="0.8" strokeLinejoin="round"/>
                            {pts.map((p,pi) => (
                              <circle key={pi} cx={p.x} cy={p.y} r="1" fill={colors[si]} stroke="#1a0e2e" strokeWidth="0.3">
                                <title>{`${labels[pi]}: ${datasets[si][pi]}`}</title>
                              </circle>
                            ))}
                          </g>
                        ))}
                      </svg>
                      <div style={{display:'flex',justifyContent:'space-between',marginTop:4}}>
                        {labels.map(l => <span key={l} style={{fontSize:isMobile?9:11,color:'var(--text-light)'}}>{l}</span>)}
                      </div>
                    </div>
                  </div>
                );
              };

              return (
                <div style={{display:'flex',flexDirection:'column',gap:0}}>
                  <div style={box}>
                    <div style={ttl}>📈 Monthly Activity Trend</div>
                    <div style={sub}>Completed, delayed, and scheduled counts per month based on month-level clicks</div>
                    <LineChartComp
                      datasets={[mData.map(d=>d.c), mData.map(d=>d.e), mData.map(d=>d.d), mData.map(d=>d.s)]}
                      labels={months}
                      colors={['#22c55e','#8B5CF6','#ef4444','#F3C036']}
                      legendLabels={['Completed','Completed Early','Delayed','Scheduled']}
                    />
                  </div>
                  <div style={box}>
                    <div style={ttl}>📊 Function Performance</div>
                    <div style={sub}>Total due dates vs completed vs delayed vs scheduled per function</div>
                    <BarGroup
                      data={[fData.map(d=>d.due), fData.map(d=>d.comp), fData.map(d=>d.del), fData.map(d=>d.sch)]}
                      labels={funcNames}
                      colors={['#6B3FA0','#22c55e','#ef4444','#F3C036']}
                      legendLabels={['Due Dates','Completed','Delayed','Scheduled']}
                    />
                  </div>
                  <div style={box}>
                    <div style={ttl}>✅ Monthly Completions by Function</div>
                    <div style={sub}>How many month-level completions each function achieved per month</div>
                    <BarGroup data={fMComp} labels={months} colors={funcColors} legendLabels={funcNames} stacked/>
                  </div>
                  <div style={box}>
                    <div style={ttl}>🔴 Monthly Delays by Function</div>
                    <div style={sub}>How many month-level delays each function has per month</div>
                    <BarGroup data={fMDel} labels={months} colors={funcColors} legendLabels={funcNames} stacked/>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* DASHBOARD VIEW — #06 (design 18a "Functions first"). New 5th tab,
              visible to everyone. Built to 18a, wired to REAL data: reads
              filteredData/allData + each activity's monthStatus (month-level, via
              the same getMS pattern the Charts view uses) and status. No new API
              calls. Respects the existing filters + year selector (filteredData is
              already year-scoped). Click a function row / month bar / item to jump
              to the Timeline filtered. Dark-first; light via the saved theme;
              responsive for mobile. Additive + reversible (Rule 2). */}
          <div className={`view-panel ${currentView==='dashboard'?'active':''}`}>
            {currentView==='dashboard' && (() => {
              const light = theme === 'light';
              const k = light ? {
                text:'#1a1028', muted:'rgba(26,16,40,0.64)', faint:'rgba(26,16,40,0.45)', border:'rgba(26,16,40,0.10)', rowLine:'rgba(26,16,40,0.06)', card:'rgba(255,255,255,0.7)', goldInk:'#7a5a00', red:'#b91c1c', dueBar:'rgba(26,16,40,0.12)', doneBar:'rgba(16,150,110,0.55)', dlBar:'rgba(220,70,90,0.6)', doneInk:'#0f7a5a', dlInk:'#b4233c'
              } : {
                text:'#ffffff', muted:'rgba(255,255,255,0.64)', faint:'rgba(255,255,255,0.42)', border:'rgba(255,255,255,0.10)', rowLine:'rgba(255,255,255,0.06)', card:'rgba(255,255,255,0.04)', goldInk:'#F3C036', red:'#fca5a5', dueBar:'rgba(255,255,255,0.14)', doneBar:'rgba(94,214,170,0.55)', dlBar:'rgba(244,114,138,0.6)', doneInk:'#7ee0bb', dlInk:'#f9a3b4'
              };
              const fullMonths = ['January','February','March','April','May','June','July','August','September','October','November','December'];
              const curIdx = new Date().getMonth();
              const curAbbr = months[curIdx], curLong = fullMonths[curIdx];
              // Month-level status read — same pattern as the Charts view's getMS.
              const getMS = (item, m) => { const ms = item.monthStatus || {}; const mi = months.indexOf(m); return ms[fullMonths[mi]] || ms[m] || ''; };
              const isDone = s => s === 'Completed' || s === 'Completed Early';
              const base = filteredData;
              // Past-due month-level instances: (activity, month) pairs whose month
              // is before the current month. Health / workload / category read these.
              const inst = [];
              base.forEach(d => (d.dueDates || []).forEach(m => { const mi = months.indexOf(m); if (mi < 0 || mi >= curIdx) return; const s = getMS(d, m); inst.push({ d, m, s, done: isDone(s), delayed: s === 'Delayed' }); }));
              const dlN = inst.filter(i => i.delayed).length;
              const doneN = inst.filter(i => i.done).length;
              const dueN = inst.length;
              const p = dueN ? doneN / dueN : 0;
              const C = 263.9;
              const state = p >= .9 ? 'On track' : p >= .75 ? 'Watch' : 'At risk';
              const h = { pct: Math.round(p * 100) + '%', doneN, dueN, dlN, dash: (C * p).toFixed(1) + ' ' + C, state,
                stBg: state === 'On track' ? 'rgba(34,197,94,.16)' : state === 'Watch' ? 'rgba(243,192,54,.2)' : 'rgba(239,68,68,.16)',
                stC: state === 'On track' ? (light ? '#15803d' : '#86efac') : state === 'Watch' ? k.goldInk : k.red,
                tiles: [
                  { label:'Delayed items', v:dlN, of:dueN, c:'#ef4444', sub:'of ' + dueN + ' due items' },
                  { label:'Due in ' + curLong, v: base.filter(d => (d.dueDates || []).includes(curAbbr)).length, of: base.length, c:'#F3C036', sub:'of ' + base.length + ' activities' },
                  { label:'On hold', v: base.filter(d => d.status === 'On Hold').length, of: base.length, c:'#6b7280', sub:'of ' + base.length + ' activities' }
                ].map(t => { const q = t.of ? t.v / t.of : 0; return { ...t, pct: Math.round(q * 100) + '%', dash: (251.3 * q).toFixed(1) + ' 251.3' }; })
              };
              const FN = [['OP','Operations','#22c55e'],['D&C','Development & Career','#3b82f6'],['T&A','Talent Acquisition','#f59e0b'],['OD','Organization Design','#a855f7'],['Com&Bn','Comp & Benefits','#ef4444'],['SBM','Strategy Business Mgmt','#06b6d4'],['ALL','Cross-Functional','#94a3b8']];
              const OL = { OP:['#E8F5E9','#2E7D32'], 'D&C':['#E3F2FD','#1565C0'], 'T&A':['#FFF3E0','#E65100'], OD:['#F3E5F5','#7B1FA2'], 'Com&Bn':['#FFEBEE','#C62828'], SBM:['#E0F2F1','#00695C'], ALL:['#FFF8E1','#FF8F00'] };
              const hx = (hh, a) => { const n = parseInt(hh.slice(1), 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'; };
              const own = (o) => { const code = (o || '').split('/')[0].trim(); const f = FN.find(x => x[0] === code) || FN[6]; const l = OL[code] || OL.ALL; return light ? { oBg: l[0], oC: l[1] } : { oBg: hx(f[2], .2), oC: f[2] }; };
              const byCode = code => base.filter(d => (d.owner || '').split('/')[0].trim() === code);
              // Scorecard is activity-level and uses each activity's own status —
              // the same definitions the summary cards use (done = Completed /
              // Completed Early; in progress = Progressing; delayed = Delayed).
              const fns = FN.map(([code, name]) => { const acts = byCode(code); const done = acts.filter(a => isDone(a.status)).length; const inprog = acts.filter(a => a.status === 'Progressing').length; const delayed = acts.filter(a => a.status === 'Delayed').length;
                return { code, name, ...own(code), total: acts.length, done, inprog, delayed, dnC: done ? '#22c55e' : k.faint, ipC: inprog ? '#f59e0b' : k.faint, dlC: delayed ? '#ef4444' : k.faint }; });
              const CATS = [['Activities/Programs/Projects','Programs/Projects'],['Maintenance Projects','Maintenance'],['Reports','Reports']];
              const cats = CATS.map(([c, short]) => { const its = inst.filter(i => i.d.category === c); const dn = its.filter(i => i.done).length; const r = its.length ? dn / its.length : 0; return { name: c, short, n: base.filter(d => d.category === c).length, pct: its.length ? Math.round(r * 100) + '%' : '—', w: (r * 100) + '%' }; });
              const maxM = Math.max(1, ...months.map(m => base.filter(d => (d.dueDates || []).includes(m)).length));
              const maxBarPx = isMobile ? 70 : 110;
              const work = months.map((m, mi) => { const due = base.filter(d => (d.dueDates || []).includes(m)); const dl = due.filter(d => getMS(d, m) === 'Delayed').length; const dn = due.filter(d => isDone(getMS(d, m))).length; const fu = due.length - dl - dn; const px = n => (n / maxM * maxBarPx); return { m, n: due.length, dn, dl, fu, hDone: px(dn), hDl: px(dl), hDue: px(fu), cur: mi === curIdx }; });
              const attnAll = [
                ...inst.filter(i => i.delayed).map(i => ({ d: i.d, why: 'Delayed in ' + i.m, tag: 'Delayed', c: '#ef4444' })),
                ...base.filter(d => d.status === 'On Hold').map(d => ({ d, why: 'Paused', tag: 'On hold', c: '#9ca3af' })),
                ...base.filter(d => !(d.dueDates && d.dueDates.length)).slice(0, 3).map(d => ({ d, why: 'No due month set', tag: 'TBD', c: k.goldInk }))
              ].map(a => ({ activity: a.d.activity, owner: a.d.owner, why: a.why, tag: a.tag, c: a.c }));
              const up = base.filter(d => (d.dueDates || []).includes(curAbbr)).map(d => ({ activity: d.activity, owner: d.owner }));
              const attn4 = attnAll.slice(0, 4), attnCount = attnAll.length;
              const up4 = up.slice(0, 4), upCount = up.length, upMore4 = Math.max(0, up.length - 4);
              const wLegend = [{ label:'Done', c:k.doneBar }, { label:'Delayed', c:k.dlBar }, { label:'Still due', c:k.dueBar }];
              // Jump-to-Timeline: reuse the existing filter/search/view setters.
              const jumpFn = code => { setFilters(f => ({ ...f, function: code })); setCurrentView('timeline'); };
              const jumpMonth = m => { setFilters(f => ({ ...f, month: m })); setCurrentView('timeline'); };
              const jumpSearch = name => { setSearchQuery(name); setCurrentView('timeline'); };
              const ringTxt = (fs) => ({ position:'absolute', inset:0, display:'flex', alignItems:'center', justifyContent:'center', fontSize:fs, fontWeight:800 });
              const cardBase = { borderRadius:16, background:k.card, border:'1px solid ' + k.border };

              const HEALTH = (
                <div style={{ ...cardBase, padding:'16px 18px', display:'flex', alignItems:'center', gap:16 }}>
                  <div style={{ position:'relative', width:76, height:76, flexShrink:0 }}>
                    <svg width="76" height="76" viewBox="0 0 100 100"><circle cx="50" cy="50" r="42" fill="none" stroke={k.border} strokeWidth="10"/><circle cx="50" cy="50" r="42" fill="none" stroke="#7B5A99" strokeWidth="10" strokeLinecap="round" strokeDasharray={h.dash} transform="rotate(-90 50 50)"/></svg>
                    <span style={ringTxt(17)}>{h.pct}</span>
                  </div>
                  <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                    <span style={{ fontSize:13, fontWeight:700 }}>Done to date</span>
                    <span style={{ fontSize:12, color:k.muted }}>{h.doneN} of {h.dueN} due items</span>
                    <span style={{ alignSelf:'flex-start', marginTop:2, padding:'2px 9px', borderRadius:999, background:h.stBg, color:h.stC, fontSize:11, fontWeight:700 }}>{h.state}</span>
                  </div>
                </div>
              );
              const TILES = h.tiles.map((t, i) => isMobile ? (
                <div key={i} style={{ ...cardBase, padding:10, display:'flex', flexDirection:'column', alignItems:'center', gap:4, textAlign:'center' }}>
                  <div style={{ position:'relative', width:44, height:44 }}>
                    <svg width="44" height="44" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="none" stroke={k.border} strokeWidth="12"/><circle cx="50" cy="50" r="40" fill="none" stroke={t.c} strokeWidth="12" strokeLinecap="round" strokeDasharray={t.dash} transform="rotate(-90 50 50)"/></svg>
                    <span style={ringTxt(10)}>{t.pct}</span>
                  </div>
                  <span style={{ fontSize:18, fontWeight:800, lineHeight:1 }}>{t.v}</span>
                  <span style={{ fontSize:10, lineHeight:1.2, color:k.muted }}>{t.label}</span>
                </div>
              ) : (
                <div key={i} style={{ ...cardBase, padding:'14px 16px', display:'flex', alignItems:'center', gap:10 }}>
                  <div style={{ flex:1, display:'flex', flexDirection:'column', gap:6, minWidth:0 }}>
                    <span style={{ display:'flex', alignItems:'center', gap:6, fontSize:12, fontWeight:600, color:k.muted }}><span style={{ width:8, height:8, borderRadius:'50%', background:t.c }}/>{t.label}</span>
                    <span style={{ fontSize:28, fontWeight:800, letterSpacing:'-.8px', lineHeight:1 }}>{t.v}</span>
                    <span style={{ fontSize:11.5, color:k.faint }}>{t.sub}</span>
                  </div>
                  <div style={{ position:'relative', width:54, height:54, flexShrink:0 }}>
                    <svg width="54" height="54" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="none" stroke={k.border} strokeWidth="12"/><circle cx="50" cy="50" r="40" fill="none" stroke={t.c} strokeWidth="12" strokeLinecap="round" strokeDasharray={t.dash} transform="rotate(-90 50 50)"/></svg>
                    <span style={ringTxt(13)}>{t.pct}</span>
                  </div>
                </div>
              ));
              const CATEGORY = (
                <div style={{ ...cardBase, padding:'14px 16px', display:'flex', flexDirection:'column', gap:8 }}>
                  <span style={{ fontSize:12, fontWeight:600, color:k.muted }}>By category</span>
                  {cats.map(c => (
                    <div key={c.name} style={{ display:'flex', flexDirection:'column', gap:3 }}>
                      <span style={{ display:'flex', justifyContent:'space-between', gap:8, fontSize:11.5 }}>
                        <span style={{ color:k.muted, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{c.short}</span>
                        <b style={{ whiteSpace:'nowrap' }}>{c.n} · {c.pct}</b>
                      </span>
                      <span style={{ height:5, borderRadius:3, background:k.border, overflow:'hidden' }}><span style={{ display:'block', height:'100%', width:c.w, background:'#7B5A99' }}/></span>
                    </div>
                  ))}
                </div>
              );
              const scPad = isMobile ? '10px 12px' : '12px 18px';
              const scGap = isMobile ? 8 : 14;
              const SCORECARD = (
                <div style={{ ...cardBase, overflow:'hidden' }}>
                  <div style={{ display:'flex', alignItems:'baseline', justifyContent:'space-between', padding:'14px 18px' }}>
                    <span style={{ fontSize:15, fontWeight:700 }}>Function scorecard</span>
                    <span style={{ fontSize:11.5, color:k.faint }}>Click a row to open its activities</span>
                  </div>
                  <div style={{ display:'grid', gridTemplateColumns:'minmax(0,1fr) repeat(4,minmax(0,1fr))', gap:scGap, padding:'8px ' + (isMobile ? '12px' : '18px'), fontSize:10.5, fontWeight:800, letterSpacing:'.06em', textTransform:'uppercase', color:k.faint, borderTop:'1px solid ' + k.rowLine, borderBottom:'1px solid ' + k.rowLine }}>
                    <span>Function</span><span style={{ textAlign:'center' }}>Total</span><span style={{ textAlign:'center' }}>In prog.</span><span style={{ textAlign:'center' }}>Done</span><span style={{ textAlign:'center' }}>Delayed</span>
                  </div>
                  {fns.map(f => (
                    <div key={f.code} onClick={() => jumpFn(f.code)} style={{ display:'grid', gridTemplateColumns:'minmax(0,1fr) repeat(4,minmax(0,1fr))', gap:scGap, alignItems:'center', padding:scPad, borderBottom:'1px solid ' + k.rowLine, cursor:'pointer' }}>
                      <span style={{ justifySelf:'start', minWidth:56, textAlign:'center', padding:'4px 12px', borderRadius:20, background:f.oBg, color:f.oC, fontSize:12, fontWeight:700, textTransform:'uppercase' }}>{f.code}</span>
                      <span style={{ textAlign:'center', fontSize:15, fontWeight:800 }}>{f.total}</span>
                      <span style={{ textAlign:'center', fontSize:15, fontWeight:800, color:f.ipC }}>{f.inprog}</span>
                      <span style={{ textAlign:'center', fontSize:15, fontWeight:800, color:f.dnC }}>{f.done}</span>
                      <span style={{ textAlign:'center', fontSize:15, fontWeight:800, color:f.dlC }}>{f.delayed}</span>
                    </div>
                  ))}
                </div>
              );
              const WORKLOAD = (
                <div style={{ ...cardBase, padding:'16px 18px', display:'flex', flexDirection:'column', gap:12 }}>
                  <div style={{ display:'flex', alignItems:'baseline', justifyContent:'space-between', flexWrap:'wrap', gap:6 }}>
                    <span style={{ fontSize:15, fontWeight:700 }}>Monthly workload</span>
                    <span style={{ display:'flex', gap:12, fontSize:11, color:k.muted }}>{wLegend.map(l => <span key={l.label} style={{ display:'flex', alignItems:'center', gap:5 }}><span style={{ width:9, height:9, borderRadius:3, background:l.c }}/>{l.label}</span>)}</span>
                  </div>
                  <div style={{ height:isMobile ? 110 : 150, display:'flex', alignItems:'flex-end', gap:isMobile ? 4 : 8, borderBottom:'1px solid ' + k.border }}>
                    {work.map(w => (
                      <div key={w.m} onClick={() => jumpMonth(w.m)} style={{ flex:1, height:'100%', display:'flex', flexDirection:'column', justifyContent:'flex-end', alignItems:'center', gap:3, cursor:'pointer' }}>
                        <span style={{ display:'flex', gap:3, fontSize:10.5, fontWeight:800, whiteSpace:'nowrap' }}>
                          {w.dn > 0 && <span style={{ color:k.doneInk }}>{w.dn}</span>}
                          {w.dn > 0 && w.dl > 0 && <span style={{ color:k.faint }}>·</span>}
                          {w.dl > 0 && <span style={{ color:k.dlInk }}>{w.dl}</span>}
                          {w.dn === 0 && w.dl === 0 && w.fu > 0 && <span style={{ color:k.muted }}>{w.fu}</span>}
                        </span>
                        <div style={{ width:'100%', borderRadius:'6px 6px 2px 2px', overflow:'hidden', display:'flex', flexDirection:'column', gap:1, outline:w.cur ? ('2px solid ' + k.goldInk) : 'none', outlineOffset:2 }}>
                          <span style={{ height:w.hDue + 'px', background:k.dueBar }}/>
                          <span style={{ height:w.hDl + 'px', background:k.dlBar }}/>
                          <span style={{ height:w.hDone + 'px', background:k.doneBar }}/>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div style={{ display:'flex', gap:isMobile ? 4 : 8 }}>
                    {work.map(w => <span key={w.m} style={{ flex:1, textAlign:'center', fontSize:10.5, fontWeight:w.cur ? 800 : 600, color:w.cur ? k.goldInk : k.faint }}>{isMobile ? w.m.charAt(0) : w.m}</span>)}
                  </div>
                </div>
              );
              const ATTENTION = (
                <div style={{ ...cardBase, padding:'16px 18px', display:'flex', flexDirection:'column', gap:6 }}>
                  <div style={{ display:'flex', alignItems:'baseline', justifyContent:'space-between', paddingBottom:4 }}>
                    <span style={{ fontSize:15, fontWeight:700 }}>Needs attention</span>
                    <span style={{ padding:'1px 9px', borderRadius:999, background:'rgba(239,68,68,.14)', color:k.red, fontSize:11.5, fontWeight:700 }}>{attnCount}</span>
                  </div>
                  {attn4.map((a, i) => (
                    <div key={i} onClick={() => jumpSearch(a.activity)} style={{ display:'grid', gridTemplateColumns:'8px minmax(0,1fr) auto', gap:10, alignItems:'center', padding:'8px 0', borderBottom:'1px solid ' + k.rowLine, cursor:'pointer' }}>
                      <span style={{ width:8, height:8, borderRadius:'50%', background:a.c }}/>
                      <span style={{ display:'flex', flexDirection:'column', gap:2, minWidth:0 }}>
                        <span style={{ fontSize:12.5, fontWeight:600, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{a.activity}</span>
                        <span style={{ fontSize:11, color:k.faint }}>{a.owner} · {a.why}</span>
                      </span>
                      <span style={{ fontSize:11, fontWeight:700, color:a.c }}>{a.tag}</span>
                    </div>
                  ))}
                  {attnCount === 0 && <span style={{ fontSize:12, color:k.faint, padding:'8px 0' }}>Nothing needs attention.</span>}
                </div>
              );
              const COMINGUP = (
                <div style={{ ...cardBase, padding:'16px 18px', display:'flex', flexDirection:'column', gap:6 }}>
                  <div style={{ display:'flex', alignItems:'baseline', justifyContent:'space-between', paddingBottom:4 }}>
                    <span style={{ fontSize:15, fontWeight:700 }}>Coming up</span>
                    <span style={{ padding:'1px 9px', borderRadius:999, background:'rgba(243,192,54,.18)', color:k.goldInk, fontSize:11.5, fontWeight:700 }}>{upCount} in {curAbbr}</span>
                  </div>
                  {up4.map((u, i) => (
                    <div key={i} onClick={() => jumpSearch(u.activity)} style={{ display:'grid', gridTemplateColumns:'36px minmax(0,1fr)', gap:10, alignItems:'center', padding:'8px 0', borderBottom:'1px solid ' + k.rowLine, cursor:'pointer' }}>
                      <span style={{ height:24, borderRadius:6, background:k.dueBar, fontSize:10, fontWeight:800, display:'flex', alignItems:'center', justifyContent:'center' }}>{curAbbr}</span>
                      <span style={{ display:'flex', flexDirection:'column', gap:2, minWidth:0 }}>
                        <span style={{ fontSize:12.5, fontWeight:600, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{u.activity}</span>
                        <span style={{ fontSize:11, color:k.faint }}>{u.owner}</span>
                      </span>
                    </div>
                  ))}
                  {upMore4 > 0 && <span onClick={() => jumpMonth(curAbbr)} style={{ paddingTop:4, fontSize:12, fontWeight:700, color:k.goldInk, cursor:'pointer' }}>+{upMore4} more →</span>}
                  {upCount === 0 && <span style={{ fontSize:12, color:k.faint, padding:'8px 0' }}>Nothing due in {curAbbr}.</span>}
                </div>
              );

              return (
                <div style={{ display:'flex', flexDirection:'column', gap:14, color:k.text }}>
                  {isMobile ? (
                    <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
                      {HEALTH}
                      <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:8 }}>{TILES}</div>
                      {CATEGORY}
                    </div>
                  ) : (
                    <div style={{ display:'grid', gridTemplateColumns:'1.05fr 1fr 1fr 1fr 1.35fr', gap:12 }}>
                      {HEALTH}{TILES}{CATEGORY}
                    </div>
                  )}
                  {SCORECARD}
                  <div style={{ display:'grid', gridTemplateColumns:isMobile ? '1fr' : '1.35fr 1fr 1fr', gap:12 }}>
                    {WORKLOAD}{ATTENTION}{COMINGUP}
                  </div>
                </div>
              );
            })()}
          </div>

        </div>
      </div>
    </div>
  );
};

export default DashboardPage;
