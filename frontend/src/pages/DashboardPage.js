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

      {/* ===== FILTERS ===== */}
      {isMobile && (
        <button onClick={() => setCollapsedCats(prev => ({...prev, _filters: !prev._filters}))} style={{width:'100%',padding:'12px',background:'var(--card-bg)',border:'1px solid var(--border)',borderRadius:10,color:'var(--text)',fontSize:14,fontWeight:600,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:collapsedCats._filters ? 0 : 8}}>
          <span>🔍 Filters</span>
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
      <div className="summary-cards">
        {(() => { const _cards = [
          { key:'total', cls:'card-total', val:total, label:'Total Activities', icon:<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/> },
          { key:'Completed', cls:'card-completed', val:completed, label:'Completed', icon:<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/> },
          { key:'Progressing', cls:'card-progress', val:progress, label:'In Progress', icon:<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 10V3L4 14h7v7l9-11h-7z"/> },
          { key:'Delayed', cls:'card-delayed', val:delayed, label:'Delayed', icon:<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/> },
          { key:'upcoming', cls:'card-upcoming', val:upcoming, label:'Upcoming (30 days)', icon:<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/> },
          { key:'On Hold', cls:'card-onhold', val:onhold, label:'On Hold', icon:<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 9v6m4-6v6m7-3a9 9 0 11-18 0 9 9 0 0118 0z"/> },
        ]; return isMobile ? [_cards[0], _cards[2], _cards[1], _cards[3]] : _cards; })().map(c => (
          <div key={c.key} className={`summary-card ${c.cls} ${activeCard===c.key?'active':''}`} onClick={()=>filterByCard(c.key)}>
            <div className="card-icon"><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor">{c.icon}</svg></div>
            <div className="card-value">{c.val}</div>
            <div className="card-label">{c.label}</div>
          </div>
        ))}
      </div>

      {/* ===== STATUS LEGEND ===== */}
      <div className="status-legend">
        {Object.entries(statusIcons).map(([s, icon]) => (
          <div key={s} className="legend-item"><span className="legend-icon">{icon}</span><span>{s}</span></div>
        ))}
      </div>

      {/* ===== VIEW SECTION ===== */}
      <div className="view-section">
        <div className="view-header">
          <div className="view-toggle">
            {[{v:'timeline',label:'Timeline',d:'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z'},
              {v:'table',label:'Table',d:'M3 10h18M3 14h18m-9-4v8m-7 0h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z'},
              {v:'cards',label:'Cards',d:'M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z'},
              {v:'charts',label:'Charts',d:'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z'}
            ].filter(({v}) => !isMobile || v !== 'table').map(({v,label,d}) => (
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
                              <div key={item.id} style={{background:'var(--card-bg)',border:'1px solid var(--border)',borderRadius:10,padding:'12px 14px'}}>
                                <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:8}}>
                                  <div style={{flex:1}}>
                                    <div style={{fontSize:13,fontWeight:600,color:'var(--text)',lineHeight:1.3}}>{idx+1}. {item.activity}</div>
                                    <div style={{display:'flex',alignItems:'center',gap:8,marginTop:6}}>
                                      <span className={`owner-badge owner-${ownerClassMap[item.owner]||'all'}`} style={{fontSize:10,padding:'2px 8px'}}>{item.owner}</span>
                                      <span style={{fontSize:11,color:'var(--text-light)'}}>{item.status}</span>
                                    </div>
                                  </div>
                                  <span className={`status-icon status-${item.status.toLowerCase().replace(/\s+/g,'')}`} style={{fontSize:18}}>{statusIcons[item.status]}</span>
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
                    <div style={{borderRadius:12,overflowX:'auto',alignSelf:'flex-start',maxWidth:'100%',border:'1px solid rgba(255,255,255,0.1)',background:'var(--card-bg,rgba(255,255,255,0.03))'}}>
                    <table style={{borderCollapse:'collapse'}}>
                      <thead><tr>
                        <th style={{...thBase, width:40, textAlign:'left'}}>#</th>
                        <th style={{...thBase, textAlign:'left', maxWidth:340}}>Activity</th>
                        <th style={{...thBase, width:110, textAlign:'center'}}>Owner</th>
                        <th style={{...thBase, width:64, textAlign:'center'}}>Status</th>
                        {tlMonths.map(m=><th key={m} style={{...thBase, width:46, textAlign:'center', ...(m===curMonth?{background:'rgba(243,192,54,0.14)',color:'#F3C036'}:{})}}>{m}</th>)}
                      </tr></thead>
                      <tbody>
                        {vis.map((item, idx) => (
                          <tr key={item.id}>
                            <td style={{...tdBase, color:'var(--text-light,rgba(255,255,255,0.45))'}}>{idx+1}</td>
                            <td title={item.activity} style={{...tdBase, fontWeight:600, color:'var(--text,#fff)', maxWidth:340, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis'}}>{item.activity}</td>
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

              const box = {background:'var(--card-bg)',border:'1px solid var(--border)',borderRadius:16,padding:isMobile?'16px':'28px',marginBottom:24,boxShadow:'0 4px 24px rgba(0,0,0,0.2)'};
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

        </div>
      </div>
    </div>
  );
};

export default DashboardPage;
