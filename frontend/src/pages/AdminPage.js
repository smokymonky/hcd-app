import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { activitiesAPI, usersAPI, dashboardsAPI } from '../services/api';
import TargetsManager from '../dashboards/TargetsManager';
import ApprovalsManager from '../dashboards/ApprovalsManager';
import DashboardsManager from '../dashboards/DashboardsManager';
import '../styles/dashboard.css';

const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const statusOptions = ['Scheduled','Progressing','Completed','Delayed','On Hold','Canceled','Completed Early'];
const categoryOptions = ['Activities/Programs/Projects','Maintenance Projects','Reports'];
const ownerOptions = ['OP','D&C','T&A','OD','Com&Bn','SBM','ALL','T&A/D&C','OD/D&C','OD/SBM','OD/Com&Bn'];
const roleOptions = ['admin','viewer','hr_director','function_head','employee','esmd','ceo'];

// Sort: by category, then owner (OP→D&C→T&A→OD→Com&Bn→SBM→ALL), then earliest due date
const ownerOrder = {OP:0,'D&C':1,'T&A':2,OD:3,'Com&Bn':4,SBM:5,ALL:6};
function getOwnerOrder(o) { const f = o.split('/')[0].trim(); return ownerOrder[f] !== undefined ? ownerOrder[f] : 99; }
function getEarliestMonth(dd) { if (!dd || dd.length === 0) return 99; return Math.min(...dd.map(m => months.indexOf(m)).filter(i => i >= 0)); }
function sortActivities(items) {
  return [...items].sort((a, b) => {
    const catOrder = {'Activities/Programs/Projects':0,'Maintenance Projects':1,'Reports':2};
    const catDiff = (catOrder[a.category]||0) - (catOrder[b.category]||0);
    if (catDiff !== 0) return catDiff;
    const ownerDiff = getOwnerOrder(a.owner) - getOwnerOrder(b.owner);
    if (ownerDiff !== 0) return ownerDiff;
    return getEarliestMonth(a.dueDates) - getEarliestMonth(b.dueDates);
  });
}

// Phase 2.5 RESTRUCTURE: year registry helpers (inline authed fetch so
// services/api.js stays untouched; mirrors DashboardPage). The year endpoints
// already exist: GET /activities/stats/years (?includeHidden=true for admin),
// POST/PUT/DELETE /activities/stats/years[/:year].
const API_BASE = process.env.REACT_APP_API_URL || 'https://hcd-app.up.railway.app/api';
function yearsAuth(path, opts = {}) {
  const token = localStorage.getItem('hcd_token');
  return fetch(`${API_BASE}/activities/stats/years${path}`, {
    ...opts,
    headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
}
// The GET returns either an array of year NUMBERS (plain) or an array of
// {year,is_hidden,hasActivities} (admin includeHidden). Normalize to rows.
function normalizeYears(data) {
  if (!Array.isArray(data)) return [];
  return data.map((d) => (d && typeof d === 'object')
    ? { year: Number(d.year), is_hidden: !!d.is_hidden, hasActivities: d.hasActivities !== false }
    : { year: Number(d), is_hidden: false, hasActivities: true });
}

const AdminPage = ({ user, onLogout }) => {
  const navigate = useNavigate();
  const isAdmin = user && String(user.role || '').toLowerCase() === 'admin';
  // 8a-3: allow deep-linking to a tab via ?tab=dashboards (from the Hub button).
  const initialTab = (() => {
    try {
      const t = new URLSearchParams(window.location.search).get('tab');
      return ['activities', 'users', 'targets', 'approvals', 'dashboards'].includes(t) ? t : 'activities';
    } catch (_) { return 'activities'; }
  })();
  const [activeTab, setActiveTab] = useState(initialTab);
  const [activities, setActivities] = useState(() => {
    const cached = localStorage.getItem('hcd_activities_cache');
    if (cached) {
      try { return sortActivities(JSON.parse(cached).map(a => ({ ...a, activity: a.name || a.activity || '', dueDates: a.due_dates || a.dueDates || [], monthStatus: a.month_status || a.monthStatus || {} }))); } catch(e) {}
    }
    return [];
  });
  const [users, setUsers] = useState([]);
  const [editItem, setEditItem] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [formType, setFormType] = useState('');
  // Phase 2.5 RESTRUCTURE: the Activities tab is now YEAR-SCOPED and hosts year
  // management. `adminYear` = the year currently in view (remembered within the
  // session via the same 'hcd_selected_year' key the dashboard uses, floor
  // 2026 — so Admin↔Dashboard stay in sync). `yearRows` = the registry
  // [{year,is_hidden,hasActivities}] (admin sees hidden too).
  const [adminYear, setAdminYear] = useState(() => {
    try {
      const s = parseInt(sessionStorage.getItem('hcd_selected_year'), 10);
      if (Number.isInteger(s) && s >= 2000 && s <= 2100) return s;
    } catch (e) {}
    return 2026;
  });
  const [yearRows, setYearRows] = useState([{ year: 2026, is_hidden: false, hasActivities: true }]);
  const loadYears = React.useCallback(async () => {
    try {
      const r = await yearsAuth(isAdmin ? '?includeHidden=true' : '');
      const data = r.ok ? await r.json() : [];
      const rows = normalizeYears(data);
      if (!rows.some((x) => x.year === 2026)) rows.push({ year: 2026, is_hidden: false, hasActivities: true });
      rows.sort((a, b) => a.year - b.year);
      setYearRows(rows);
    } catch (e) { /* non-fatal: keep current rows */ }
  }, [isAdmin]);
  useEffect(() => { loadYears(); }, [loadYears]);
  // Switch the Activities-tab year AND remember it for the session (keeps the
  // dashboard in sync on return).
  const changeAdminYear = (y) => {
    const yy = parseInt(y, 10);
    if (!Number.isInteger(yy)) return;
    setAdminYear(yy);
    try { sessionStorage.setItem('hcd_selected_year', String(yy)); } catch (e) {}
  };
  const [message, setMessage] = useState({ text: '', type: '' });
  const [loading, setLoading] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [showInactive, setShowInactive] = useState(false);

  // ACCESS MGMT — module-access section state (Edit User modal, edit mode only)
  const [accessRows, setAccessRows] = useState([]);       // [{module_id, module_code, module_name, access_level, source}]
  const [accessLoading, setAccessLoading] = useState(false);
  const [accessError, setAccessError] = useState(null);
  const [allModules, setAllModules] = useState([]);        // [{id, code, name}] for the Add dropdown
  const [grantModuleId, setGrantModuleId] = useState('');
  const [grantLevel, setGrantLevel] = useState('viewer');
  const [grantBusy, setGrantBusy] = useState(false);

  // Set theme on mount
  useEffect(() => {
    const theme = localStorage.getItem('hcd-theme') || 'dark';
    document.body.setAttribute('data-theme', theme);
  }, []);

  // Filters
  const [adminSearch, setAdminSearch] = useState('');
  const [adminFilterFunc, setAdminFilterFunc] = useState('all');
  const [adminFilterCat, setAdminFilterCat] = useState('all');
  const [adminFilterStatus, setAdminFilterStatus] = useState('all');

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Load both on mount, refresh when tab changes.
  // PHASE 2B: 'targets' tab manages its own data fetching inside TargetsManager,
  // so this loader does no extra work for that tab (activities + users still
  // re-fetched on tab change for fresh data when admin returns to those tabs).
  useEffect(() => {
    loadActivities();
    loadUsers();
  }, [activeTab]);

  // Phase 2.5 RESTRUCTURE: re-scope the activities list whenever the viewed
  // year changes (each year standalone).
  useEffect(() => {
    loadActivities();
  }, [adminYear]);

  // Map API fields to frontend fields
  const mapActivity = (a) => ({
    ...a,
    activity: a.name || a.activity || '',
    dueDates: a.due_dates || a.dueDates || [],
    monthStatus: a.month_status || a.monthStatus || {},
  });

  const loadActivities = async () => {
    try {
      // Phase 2.5 RESTRUCTURE: year-scoped — fetch ONLY the viewed year so the
      // list + the 'Activities (N)' count reflect that year alone.
      const data = await activitiesAPI.getAll({ year: adminYear });
      let items = [];
      if (data && data.activities) items = data.activities;
      else if (Array.isArray(data)) items = data;
      // Always set (even when empty) so switching to an empty year clears the
      // list instead of showing the previous year's rows.
      setActivities(sortActivities(items.map(mapActivity)));
      // Keep the dashboard's 2026 cache fresh — but ONLY for 2026, never
      // overwrite it with another year's data (Rule 4 / Rule 9).
      if (Number(adminYear) === 2026) {
        localStorage.setItem('hcd_activities_cache', JSON.stringify(items));
      }
    } catch (e) {
      console.log('API not available:', e.message);
    }
  };

  const loadUsers = async () => {
    try {
      const data = await usersAPI.getAll();
      if (data && data.users) setUsers(data.users);
      else if (Array.isArray(data)) setUsers(data);
    } catch (e) {
      console.log('Could not load users:', e.message);
    }
  };

  const showMessage = (text, type = 'success') => {
    setMessage({ text, type });
    setTimeout(() => setMessage({ text: '', type: '' }), 4000);
  };

  // Activity CRUD
  const handleCreateActivity = () => {
    setEditItem({
      activity: '', owner: 'OP', category: 'Activities/Programs/Projects',
      // Phase 2.5 RESTRUCTURE: default the new activity's year to the year
      // currently in view (not hardcoded 2026), so it lands where expected.
      subcategory: '', status: 'Scheduled', dueDates: [], monthStatus: {}, description: '', notes: '', year: adminYear
    });
    setFormType('create-activity');
    setShowForm(true);
  };

  // Phase 2.5 RESTRUCTURE: year management (moved here from the dashboard).
  // Reuses the same server guards (2026 protected, empty-only delete) and
  // surfaces every outcome via showMessage (Rule 5 — no silent handling).
  async function handleAddYear() {
    const last = yearRows.length ? yearRows[yearRows.length - 1].year : 2026;
    const input = window.prompt('Add a year (2000–2100):', String(last + 1));
    if (input === null) return;
    const y = parseInt(input, 10);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) { showMessage('Enter a valid year between 2000 and 2100.', 'error'); return; }
    try {
      const r = await yearsAuth('', { method: 'POST', body: JSON.stringify({ year: y }) });
      if (!r.ok) { const e = await r.json().catch(() => ({})); showMessage(e.error || 'Could not add year.', 'error'); return; }
      await loadYears();
      changeAdminYear(y);
      showMessage(`Year ${y} added.`);
    } catch (e) { showMessage('Could not add year.', 'error'); }
  }
  async function toggleHideYear(y, hide) {
    try {
      const r = await yearsAuth(`/${y}`, { method: 'PUT', body: JSON.stringify({ is_hidden: hide }) });
      if (!r.ok) { const er = await r.json().catch(() => ({})); showMessage(er.error || 'Could not change visibility.', 'error'); return; }
      await loadYears();
      showMessage(`Year ${y} ${hide ? 'hidden' : 'unhidden'}.`);
    } catch (e) { showMessage('Could not change visibility.', 'error'); }
  }
  async function deleteYear(y) {
    if (!window.confirm(`Delete year ${y}? (Only empty years can be deleted.)`)) return;
    try {
      const r = await yearsAuth(`/${y}`, { method: 'DELETE' });
      if (!r.ok) { const er = await r.json().catch(() => ({})); showMessage(er.error || 'Could not delete year.', 'error'); return; }
      if (adminYear === y) changeAdminYear(2026);
      await loadYears();
      showMessage(`Year ${y} deleted.`);
    } catch (e) { showMessage('Could not delete year.', 'error'); }
  }

  const handleEditActivity = (item) => {
    setEditItem({ ...item });
    setFormType('edit-activity');
    setShowForm(true);
  };

  const handleSaveActivity = async () => {
    if (!editItem.activity.trim()) { showMessage('Activity name is required', 'error'); return; }
    setLoading(true);
    // Map frontend fields back to API fields
    const apiData = {
      name: editItem.activity,
      owner: editItem.owner,
      category: editItem.category,
      status: editItem.status,
      due_dates: editItem.dueDates,
      month_status: editItem.monthStatus || {},
      description: editItem.description || '',
      notes: editItem.notes || '',
      year: (editItem.year == null || editItem.year === '') ? 2026 : parseInt(editItem.year, 10),
    };
    try {
      if (formType === 'create-activity') {
        await activitiesAPI.create(apiData);
        showMessage('Activity created successfully!');
      } else {
        await activitiesAPI.update(editItem.id, apiData);
        showMessage('Activity updated successfully!');
      }
      await loadActivities();
      setShowForm(false);
      setEditItem(null);
    } catch (e) {
      showMessage('Error: ' + e.message, 'error');
    }
    setLoading(false);
  };

  const handleDeleteActivity = async (id) => {
    if (!window.confirm('Are you sure you want to delete this activity?')) return;
    try {
      await activitiesAPI.delete(id);
      showMessage('Activity deleted successfully!');
      await loadActivities();
    } catch (e) {
      showMessage('Error: ' + e.message, 'error');
    }
  };

  const handleStatusChange = async (item, newStatus) => {
    setActivities(prev => prev.map(a => a.id === item.id ? { ...a, status: newStatus } : a));
    showMessage(`Status changed to ${newStatus}`);
    try {
      await activitiesAPI.updateStatus(item.id, newStatus, item.monthStatus || item.month_status || {});
      loadActivities();
    } catch (e) {
      showMessage('Error: Failed to save status - ' + e.message, 'error');
    }
  };

  const handleMonthToggle = async (item, month) => {
    const ms = { ...(item.monthStatus || item.month_status || {}) };
    const current = ms[month] || '';
    let newStatus;
    if (!current || current === 'Scheduled') {
      ms[month] = 'Completed';
      newStatus = 'Completed';
    } else if (current === 'Completed') {
      ms[month] = 'Delayed';
      newStatus = 'Delayed';
    } else if (current === 'Delayed') {
      ms[month] = 'Completed Early';
      newStatus = 'Completed Early';
    } else {
      delete ms[month];
      newStatus = 'Scheduled';
    }
    setActivities(prev => prev.map(a => a.id === item.id ? { ...a, monthStatus: { ...ms }, month_status: { ...ms } } : a));
    showMessage(`${month} → ${newStatus}`);
    try {
      await activitiesAPI.updateStatus(item.id, item.status, ms);
      loadActivities();
    } catch (e) {
      showMessage('Error: Failed to save - ' + e.message, 'error');
    }
  };

  // User CRUD
  const handleCreateUser = () => {
    setEditItem({ name: '', email: '', password: '', role: 'viewer', function: 'OP' });
    setFormType('create-user');
    setShowForm(true);
  };

  const handleEditUser = (u) => {
    setEditItem({ ...u, password: '' });
    setFormType('edit-user');
    setShowForm(true);
    loadUserAccess(u.id);
  };

  // ACCESS MGMT — load the user's module-access rows + module catalog for
  // the Add dropdown. Called when the Edit User modal opens.
  const loadUserAccess = async (userId) => {
    if (!userId) return;
    setAccessLoading(true);
    setAccessError(null);
    setGrantModuleId('');
    setGrantLevel('viewer');
    try {
      const [rows, modules] = await Promise.all([
        usersAPI.getAccess(userId),
        allModules.length ? Promise.resolve(allModules) : dashboardsAPI.listModules(),
      ]);
      setAccessRows(Array.isArray(rows) ? rows : []);
      if (!allModules.length && Array.isArray(modules)) setAllModules(modules);
    } catch (err) {
      console.error('[AdminPage] load access failed:', err);
      setAccessError('Could not load module access.');
    } finally {
      setAccessLoading(false);
    }
  };

  const handleGrantAccess = async () => {
    if (!editItem?.id || !grantModuleId) return;
    setGrantBusy(true);
    try {
      await usersAPI.grantAccess(editItem.id, {
        module_id: Number(grantModuleId),
        access_level: grantLevel,
      });
      await loadUserAccess(editItem.id);
      showMessage('Module access granted.', 'success');
    } catch (err) {
      console.error('[AdminPage] grant failed:', err);
      showMessage(`Grant failed: ${err.message || 'unknown error'}`, 'error');
    } finally {
      setGrantBusy(false);
    }
  };

  const handleRevokeAccess = async (moduleId) => {
    if (!editItem?.id) return;
    try {
      await usersAPI.revokeAccess(editItem.id, moduleId);
      await loadUserAccess(editItem.id);
      showMessage('Module access removed.', 'success');
    } catch (err) {
      console.error('[AdminPage] revoke failed:', err);
      showMessage(`Remove failed: ${err.message || 'unknown error'}`, 'error');
    }
  };

  const handleSaveUser = async () => {
    if (!editItem.name?.trim() || !editItem.email?.trim()) { showMessage('Name and email are required', 'error'); return; }
    if (formType === 'create-user' && !editItem.password?.trim()) { showMessage('Password is required', 'error'); return; }
    setLoading(true);
    try {
      if (formType === 'create-user') {
        await usersAPI.create(editItem);
        showMessage('User created successfully!');
      } else {
        const data = { ...editItem };
        if (!data.password) delete data.password;
        await usersAPI.update(editItem.id, data);
        showMessage('User updated successfully!');
      }
      await loadUsers();
      setShowForm(false);
      setEditItem(null);
    } catch (e) {
      showMessage('Error: ' + e.message, 'error');
    }
    setLoading(false);
  };

  const handleDeleteUser = async (id) => {
    if (!window.confirm('Are you sure you want to deactivate this user?')) return;
    try {
      await usersAPI.delete(id);
      showMessage('User deactivated successfully!');
      await loadUsers();
    } catch (e) {
      showMessage('Error: ' + e.message, 'error');
    }
  };

  const handleReactivateUser = async (id) => {
    try {
      await usersAPI.update(id, { is_active: true });
      showMessage('User reactivated successfully!');
      await loadUsers();
    } catch (e) {
      showMessage('Error: ' + e.message, 'error');
    }
  };

  const closeForm = () => { setShowForm(false); setEditItem(null); setAccessRows([]); setAccessError(null); setGrantModuleId(''); };

  // Due dates toggle
  const toggleDueDate = (month) => {
    if (!editItem) return;
    const dd = [...(editItem.dueDates || [])];
    const idx = dd.indexOf(month);
    if (idx >= 0) dd.splice(idx, 1); else dd.push(month);
    setEditItem({ ...editItem, dueDates: dd });
  };

  return (
    <div className="dashboard-container">
      {/* Header */}
      <header className="header" style={isMobile ? S.headerMobile : undefined}>
        <div className="header-left" style={isMobile ? S.headerLeftMobile : undefined}>
          <div className="header-logo">
            <svg viewBox="0 0 180 50" fill="currentColor">
              <text x="0" y="28" fontFamily="Inter, sans-serif" fontSize="18" fontWeight="600">Abdul Latif Jameel</text>
              <text x="0" y="44" fontFamily="Inter, sans-serif" fontSize="12" fontWeight="500" fill="var(--text-light)">FINANCE</text>
            </svg>
          </div>
          {!isMobile && <div className="header-divider" />}
          <div className="header-title"><h1>Admin Panel</h1></div>
        </div>
        <div className="header-right" style={isMobile ? S.headerRightMobile : undefined}>
          <button className="btn-theme" onClick={() => navigate('/dashboard')} style={{fontSize:'14px',width:'auto',padding:isMobile?'10px 16px':'0 16px',gap:'8px',display:'flex',alignItems:'center',...(isMobile?{minHeight:40,flex:1,justifyContent:'center'}:{})}}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 19l-7-7 7-7"/></svg>
            Dashboard
          </button>
          <div style={{display:'flex',alignItems:'center',gap:'8px',...(isMobile?{flex:1,justifyContent:'flex-end'}:{paddingLeft:'16px',borderLeft:'1px solid var(--border-color)'})}}>
            <span style={{color:'var(--text-secondary)',fontSize:'13px',fontWeight:500}}>{user?.name || 'Admin'}</span>
            <button onClick={() => { if(onLogout) onLogout(); navigate('/login'); }} style={{...S.logoutBtn,...(isMobile?{minHeight:40}:{})}}>Logout</button>
          </div>
        </div>
      </header>

      {/* Message */}
      {message.text && (
        <div style={{...S.message, background: message.type === 'error' ?
          'rgba(239,68,68,0.1)' : 'rgba(34,197,94,0.1)', borderColor: message.type === 'error' ? 'rgba(239,68,68,0.3)' : 'rgba(34,197,94,0.3)', color: message.type === 'error' ? '#ef4444' : '#22c55e'}}>
          {message.type === 'error' ? '⚠️' : '✅'} {message.text}
        </div>
      )}

      {/* Tabs — MOBILE FIX: 2×2 full-width grid on phones (4 desktop tabs
          overflow a 380px screen with no way to reach the rest). Desktop
          rendering unchanged. */}
      <div style={isMobile ? S.tabsMobile : S.tabs}>
        <button style={{...S.tab, ...(isMobile?S.tabMobile:{}), ...(activeTab==='activities'?S.tabActive:{})}} onClick={()=>setActiveTab('activities')}>📋 Activities ({activities.length})</button>
        <button style={{...S.tab, ...(isMobile?S.tabMobile:{}), ...(activeTab==='users'?S.tabActive:{})}} onClick={()=>setActiveTab('users')}>👥 Users</button>
        <button style={{...S.tab, ...(isMobile?S.tabMobile:{}), ...(activeTab==='targets'?S.tabActive:{})}} onClick={()=>setActiveTab('targets')}>🎯 Targets</button>
        <button style={{...S.tab, ...(isMobile?S.tabMobile:{}), ...(activeTab==='approvals'?S.tabActive:{})}} onClick={()=>setActiveTab('approvals')}>✅ Approvals</button>
        <button style={{...S.tab, ...(isMobile?S.tabMobile:{}), ...(activeTab==='dashboards'?S.tabActive:{})}} onClick={()=>setActiveTab('dashboards')}>🗂️ Dashboards</button>
      </div>

      {/* Activities Tab */}
      {activeTab === 'activities' && (
        <div className="view-section">
          <div className="view-header" style={{justifyContent:'space-between'}}>
            <h3 style={{color:'var(--text-primary)',fontSize:'16px'}}>Manage Activities</h3>
            <button className="btn-export" onClick={handleCreateActivity}>+ New Activity</button>
          </div>
          {/* Phase 2.5 RESTRUCTURE: year scope + management. The selector scopes
              the list below to one year; admins can add / hide / unhide / delete
              years here (2026 is protected; empty-only delete). */}
          {(() => {
            const curRow = yearRows.find((r) => r.year === adminYear) || { year: adminYear, is_hidden: false, hasActivities: true };
            return (
              <div style={{display:'flex',gap:'8px',padding:'4px 16px 0',flexWrap:'wrap',alignItems:'center'}}>
                <span style={{fontSize:13,color:'var(--text-light)',fontWeight:600}}>Year</span>
                <select value={String(adminYear)} onChange={(e)=>changeAdminYear(e.target.value)} style={S.adminFilter}>
                  {yearRows.map((r) => <option key={r.year} value={r.year}>{r.year}{r.is_hidden ? ' (hidden)' : ''}</option>)}
                </select>
                {isAdmin && (
                  <>
                    <button onClick={handleAddYear} title="Add a year"
                      style={{...S.adminFilter, cursor:'pointer', fontWeight:600, color:'#F3C036', border:'1px solid rgba(243,192,54,0.4)'}}>+ Add year</button>
                    {curRow.year !== 2026 && (
                      <button onClick={()=>toggleHideYear(curRow.year, !curRow.is_hidden)} title={curRow.is_hidden ? 'Unhide this year (show on the dashboard)' : 'Hide this year from the dashboard'}
                        style={{...S.adminFilter, cursor:'pointer', fontWeight:600}}>{curRow.is_hidden ? '◡ Unhide' : '◠ Hide'}</button>
                    )}
                    {curRow.year !== 2026 && !curRow.hasActivities && (
                      <button onClick={()=>deleteYear(curRow.year)} title="Delete this empty year"
                        style={{...S.adminFilter, cursor:'pointer', fontWeight:600, color:'#ef4444', border:'1px solid rgba(239,68,68,0.3)'}}>✕ Delete</button>
                    )}
                    {curRow.is_hidden && <span style={{fontSize:11,color:'var(--text-light)'}}>Hidden from the dashboard</span>}
                    {curRow.year !== 2026 && curRow.hasActivities && <span style={{fontSize:11,color:'var(--text-light)'}}>Has activities — empty it to delete</span>}
                  </>
                )}
              </div>
            );
          })()}
          {/* Admin Filters */}
          <div style={{display:'flex',gap:'8px',padding:'12px 16px',flexWrap:'wrap',alignItems:'center'}}>
            <input type="text" placeholder="🔍 Search activities..." value={adminSearch} onChange={e=>setAdminSearch(e.target.value)}
              style={{...S.adminFilter, flex:'1', minWidth:'180px'}} />
            <select value={adminFilterFunc} onChange={e=>setAdminFilterFunc(e.target.value)} style={S.adminFilter}>
              <option value="all">All Functions</option>
              {['OP','D&C','T&A','OD','Com&Bn','SBM','ALL'].map(f=><option key={f} value={f}>{f}</option>)}
            </select>
            <select value={adminFilterCat} onChange={e=>setAdminFilterCat(e.target.value)} style={S.adminFilter}>
              <option value="all">All Categories</option>
              {categoryOptions.map(c=><option key={c} value={c}>{c}</option>)}
            </select>
            <select value={adminFilterStatus} onChange={e=>setAdminFilterStatus(e.target.value)} style={S.adminFilter}>
              <option value="all">All Status</option>
              {statusOptions.map(s=><option key={s} value={s}>{s}</option>)}
            </select>
            {(adminSearch||adminFilterFunc!=='all'||adminFilterCat!=='all'||adminFilterStatus!=='all') && (
              <button onClick={()=>{setAdminSearch('');setAdminFilterFunc('all');setAdminFilterCat('all');setAdminFilterStatus('all');}}
                style={{...S.adminFilter, background:'rgba(239,68,68,0.1)', border:'1px solid rgba(239,68,68,0.3)', color:'#ef4444', cursor:'pointer', fontWeight:600}}>✕ Reset</button>
            )}
          </div>
          <div style={{padding:'16px',overflowX:isMobile?'hidden':'auto'}}>
            {(() => {
              const filtered = activities.filter(item => {
                if (adminSearch && !item.activity.toLowerCase().includes(adminSearch.toLowerCase())) return false;
                if (adminFilterFunc !== 'all' && !item.owner.split('/').map(o=>o.trim()).includes(adminFilterFunc)) return false;
                if (adminFilterCat !== 'all' && item.category !== adminFilterCat) return false;
                if (adminFilterStatus !== 'all' && item.status !== adminFilterStatus) return false;
                return true;
              });

              if (isMobile) {
                return (
                  <div style={{display:'flex',flexDirection:'column',gap:10}}>
                    {filtered.map((item, idx) => (
                      <div key={item.id} style={{background:'var(--card-bg)',border:'1px solid var(--border)',borderRadius:10,padding:'14px'}}>
                        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start'}}>
                          <div style={{flex:1}}>
                            <div style={{fontSize:13,fontWeight:600,color:'var(--text)',lineHeight:1.3,marginBottom:6}}>{idx+1}. {item.activity}</div>
                            <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
                              <span className={`owner-badge owner-${getOwnerClass(item.owner)}`} style={{fontSize:10,padding:'2px 8px'}}>{item.owner}</span>
                              <span style={{fontSize:11,color:'var(--text-light)'}}>{item.category.replace('Activities/Programs/Projects','Activities')}</span>
                            </div>
                          </div>
                          <div style={{display:'flex',gap:4}}>
                            <button onClick={() => handleEditActivity(item)} style={S.editBtn} title="Edit">✏️</button>
                            <button onClick={() => handleDeleteActivity(item.id)} style={S.deleteBtn} title="Delete">🗑️</button>
                          </div>
                        </div>
                        <div style={{marginTop:8,display:'flex',alignItems:'center',gap:8}}>
                          <span style={{fontSize:11,color:'var(--text-light)'}}>Status:</span>
                          <select value={item.status} onChange={e => handleStatusChange(item, e.target.value)}
                            style={{...S.statusSelect,fontSize:12,padding:'4px 8px'}}>
                            {statusOptions.map(s => <option key={s} value={s}>{s}</option>)}
                          </select>
                        </div>
                        {item.dueDates && item.dueDates.length > 0 && (
                          <div style={{marginTop:8}}>
                            <span style={{fontSize:11,color:'var(--text-light)',marginBottom:4,display:'block'}}>Due Dates (tap to cycle status):</span>
                            <div style={{display:'flex',flexWrap:'wrap',gap:3}}>
                              {months.map(m => {
                                const isDue = item.dueDates?.includes(m);
                                if (!isDue) return null;
                                const mStatus = item.monthStatus?.[m] || '';
                                const colors = {
                                  'Completed': { bg:'#22c55e', color:'#fff', icon:'✓' },
                                  'Delayed': { bg:'#ef4444', color:'#fff', icon:'!' },
                                  'Completed Early': { bg:'#a855f7', color:'#fff', icon:'★' },
                                };
                                const c = colors[mStatus];
                                return (
                                  <span key={m} onClick={() => handleMonthToggle(item, m)}
                                    style={{display:'inline-flex',alignItems:'center',justifyContent:'center',height:24,borderRadius:5,fontSize:10,fontWeight:700,background:c?c.bg:'#F3C036',color:c?c.color:'#371E54',padding:'0 8px',cursor:'pointer'}}>
                                    {c ? `${c.icon} ${m.substring(0,3)}` : m.substring(0,3)}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                );
              }

              return (
                <table className="data-table">
                  <thead><tr>
                    <th>#</th><th>Activity</th><th>Owner</th><th>Category</th><th>Status</th><th>Due Dates</th><th>Actions</th>
                  </tr></thead>
                  <tbody>
                    {filtered.map((item, idx) => (
                      <tr key={item.id}>
                        <td>{idx + 1}</td>
                        <td className="activity-name">{item.activity}</td>
                        <td><span className={`owner-badge owner-${getOwnerClass(item.owner)}`}>{item.owner}</span></td>
                        <td style={{fontSize:'12px'}}>{item.category}</td>
                        <td>
                          <select value={item.status} onChange={e => handleStatusChange(item, e.target.value)}
                            style={S.statusSelect}>
                            {statusOptions.map(s => <option key={s} value={s}>{s}</option>)}
                          </select>
                        </td>
                        <td>
                          <div style={{display:'flex',flexWrap:'wrap',gap:'2px'}}>
                            {months.map(m => {
                              const isDue = item.dueDates?.includes(m);
                              const mStatus = item.monthStatus?.[m] || '';
                              if (!isDue) return <span key={m} style={S.monthDot}></span>;
                              const colors = {
                                'Completed': { bg:'#22c55e', color:'#fff', icon:'✓', next:'Delayed' },
                                'Delayed': { bg:'#ef4444', color:'#fff', icon:'!', next:'Completed Early' },
                                'Completed Early': { bg:'#a855f7', color:'#fff', icon:'★', next:'Scheduled (reset)' },
                              };
                              const c = colors[mStatus];
                              return (
                                <span key={m} onClick={() => handleMonthToggle(item, m)}
                                  style={{...S.monthTag, background: c ? c.bg : '#F3C036', color: c ? c.color : '#371E54', cursor:'pointer'}}
                                  title={`${m}: ${mStatus || 'Scheduled'} → Click for ${c ? c.next : 'Completed'}`}>
                                  {c ? c.icon : m.charAt(0)}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                        <td>
                          <div style={{display:'flex',gap:'4px'}}>
                            <button onClick={() => handleEditActivity(item)} style={S.editBtn} title="Edit">✏️</button>
                            <button onClick={() => handleDeleteActivity(item.id)} style={S.deleteBtn} title="Delete">🗑️</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              );
            })()}
          </div>
        </div>
      )}

      {/* Users Tab */}
      {activeTab === 'users' && (
        <div className="view-section">
          <div className="view-header" style={{justifyContent:'space-between',flexWrap:'wrap',gap:10}}>
            <h3 style={{color:'var(--text-primary)',fontSize:'16px'}}>Manage Users</h3>
            <div style={{display:'flex',alignItems:'center',gap:12}}>
              <label style={{display:'flex',alignItems:'center',gap:8,cursor:'pointer',fontSize:13,color:'var(--text-light)'}}>
                <div onClick={()=>setShowInactive(!showInactive)} style={{width:36,height:20,borderRadius:10,background:showInactive?'#F3C036':'rgba(255,255,255,0.15)',position:'relative',cursor:'pointer',transition:'background 0.3s'}}>
                  <div style={{width:16,height:16,borderRadius:8,background:'#fff',position:'absolute',top:2,left:showInactive?18:2,transition:'left 0.3s',boxShadow:'0 1px 3px rgba(0,0,0,0.3)'}}/>
                </div>
                Show inactive
              </label>
              <button className="btn-export" onClick={handleCreateUser}>+ New User</button>
            </div>
          </div>
          <div style={{padding:'16px',overflowX:isMobile?'hidden':'auto'}}>
            {(() => {
              const displayUsers = showInactive ? users : users.filter(u => u.is_active !== false);
              if (isMobile) {
                return (
                  <div style={{display:'flex',flexDirection:'column',gap:10}}>
                    {displayUsers.length > 0 ? displayUsers.map((u, idx) => (
                      <div key={u.id} style={{background:'var(--card-bg)',border:'1px solid var(--border)',borderRadius:10,padding:'14px',opacity:u.is_active===false?0.5:1}}>
                        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start'}}>
                          <div>
                            <div style={{fontSize:14,fontWeight:600,color:'var(--text)'}}>
                              {u.name}
                              {u.is_active===false && <span style={{marginLeft:8,fontSize:10,padding:'2px 8px',borderRadius:4,background:'rgba(239,68,68,0.2)',color:'#ef4444'}}>Inactive</span>}
                            </div>
                            <div style={{fontSize:12,color:'var(--text-light)',marginTop:2}}>{u.email}</div>
                          </div>
                          <div style={{display:'flex',gap:4}}>
                            {u.is_active===false ? (
                              <button onClick={() => handleReactivateUser(u.id)} style={{...S.editBtn,fontSize:11,padding:'4px 10px'}} title="Reactivate">↩️ Reactivate</button>
                            ) : (
                              <>
                                <button onClick={() => handleEditUser(u)} style={S.editBtn} title="Edit">✏️</button>
                                <button onClick={() => handleDeleteUser(u.id)} style={S.deleteBtn} title="Deactivate">🗑️</button>
                              </>
                            )}
                          </div>
                        </div>
                        <div style={{display:'flex',gap:8,marginTop:8,flexWrap:'wrap',alignItems:'center'}}>
                          <span style={{...S.roleBadge, background: u.role === 'admin' ? 'rgba(243,192,54,0.2)' : 'rgba(168,136,190,0.2)', color: u.role === 'admin' ? '#F3C036' : '#A888BE'}}>{u.role}</span>
                          <span style={{fontSize:11,color:'var(--text-light)'}}>{u.function || '-'}</span>
                          <span style={{fontSize:11,color:u.function&&!moduleAccessFromFunction(u.function).startsWith('—')?'#A888BE':'var(--text-light)'}}>
                            · {u.function ? moduleAccessFromFunction(u.function) : '— none (manual)'}
                          </span>
                        </div>
                      </div>
                    )) : <div style={{textAlign:'center',padding:'40px',color:'var(--text-light)'}}>Loading users or no users found...</div>}
                  </div>
                );
              } else {
                return (
                  <table className="data-table">
                    <thead><tr>
                      <th>#</th><th>Name</th><th>Email</th><th>Role</th><th>Function</th><th>Module access</th><th>Status</th><th>Actions</th>
                    </tr></thead>
                    <tbody>
                      {displayUsers.length > 0 ? displayUsers.map((u, idx) => (
                        <tr key={u.id} style={{opacity:u.is_active===false?0.5:1}}>
                          <td>{idx + 1}</td>
                          <td style={{fontWeight:500}}>{u.name}</td>
                          <td>{u.email}</td>
                          <td><span style={{...S.roleBadge, background: u.role === 'admin' ? 'rgba(243,192,54,0.2)' : 'rgba(168,136,190,0.2)', color: u.role === 'admin' ? '#F3C036' : '#A888BE'}}>{u.role}</span></td>
                          <td>{u.function || '-'}</td>
                          <td>
                            <span style={{fontSize:11,color:u.function&&moduleAccessFromFunction(u.function).startsWith('—')?'var(--text-light)':'#A888BE',fontWeight:500}}>
                              {u.function ? moduleAccessFromFunction(u.function) : '— none (manual)'}
                            </span>
                          </td>
                          <td>
                            <span style={{fontSize:11,padding:'3px 10px',borderRadius:4,fontWeight:600,
                              background:u.is_active===false?'rgba(239,68,68,0.15)':'rgba(34,197,94,0.15)',
                              color:u.is_active===false?'#ef4444':'#22c55e'
                            }}>{u.is_active===false?'Inactive':'Active'}</span>
                          </td>
                          <td>
                            <div style={{display:'flex',gap:'4px'}}>
                              {u.is_active===false ? (
                                <button onClick={() => handleReactivateUser(u.id)} style={{...S.editBtn,fontSize:11,padding:'4px 10px'}} title="Reactivate">↩️ Reactivate</button>
                              ) : (
                                <>
                                  <button onClick={() => handleEditUser(u)} style={S.editBtn} title="Edit">✏️</button>
                                  <button onClick={() => handleDeleteUser(u.id)} style={S.deleteBtn} title="Deactivate">🗑️</button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      )) : (
                        <tr><td colSpan="8" style={{textAlign:'center',padding:'40px',color:'var(--text-light)'}}>Loading users or no users found...</td></tr>
                      )}
                    </tbody>
                  </table>
                );
              }
            })()}
          </div>
        </div>
      )}

      {/* Targets Tab (Phase 2B) */}
      {activeTab === 'targets' && (
        <div className="view-section" style={{padding:'16px', overflow:'visible'}}>
          <TargetsManager />
        </div>
      )}

      {/* Approvals Tab (Phase 2C) */}
      {activeTab === 'approvals' && (
        <div className="view-section" style={{padding:'16px', overflow:'visible'}}>
          <ApprovalsManager />
        </div>
      )}

      {/* Dashboards Tab (Phase 8a-3) */}
      {activeTab === 'dashboards' && (
        <div className="view-section" style={{padding:'16px', overflow:'visible'}}>
          <DashboardsManager />
        </div>
      )}

      {/* Modal Form */}
      {showForm && editItem && (
        <div style={S.overlay} onClick={closeForm}>
          <div style={S.modal} onClick={e => e.stopPropagation()}>
            <div style={S.modalHeader}>
              <h2 style={{color:'#fff',fontSize:'18px',margin:0}}>
                {formType === 'create-activity' ? '➕ New Activity' :
                 formType === 'edit-activity' ? '✏️ Edit Activity' :
                 formType === 'create-user' ? '➕ New User' : '✏️ Edit User'}
              </h2>
              <button onClick={closeForm} style={S.closeBtn}>✕</button>
            </div>
            <div style={S.modalBody}>
              {(formType === 'create-activity' || formType === 'edit-activity') && (
                <>
                  <div style={S.field}>
                    <label style={S.fieldLabel}>Activity Name *</label>
                    <input style={S.fieldInput} value={editItem.activity || ''} onChange={e => setEditItem({...editItem, activity: e.target.value})} placeholder="Enter activity name" />
                  </div>
                  <div style={S.fieldRow}>
                    <div style={S.field}>
                      <label style={S.fieldLabel}>Owner *</label>
                      <select style={S.fieldInput} value={editItem.owner || 'OP'} onChange={e => setEditItem({...editItem, owner: e.target.value})}>
                        {ownerOptions.map(o => <option key={o} value={o}>{o}</option>)}
                      </select>
                    </div>
                    <div style={S.field}>
                      <label style={S.fieldLabel}>Category *</label>
                      <select style={S.fieldInput} value={editItem.category || ''} onChange={e => setEditItem({...editItem, category: e.target.value})}>
                        {categoryOptions.map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </div>
                  </div>
                  <div style={S.fieldRow}>
                    <div style={S.field}>
                      <label style={S.fieldLabel}>Status</label>
                      <select style={S.fieldInput} value={editItem.status || 'Scheduled'} onChange={e => setEditItem({...editItem, status: e.target.value})}>
                        {statusOptions.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>
                    <div style={S.field}>
                      <label style={S.fieldLabel}>Year *</label>
                      <select style={S.fieldInput} value={String(editItem.year || 2026)} onChange={e => setEditItem({...editItem, year: parseInt(e.target.value, 10)})}>
                        {Array.from(new Set([...yearRows.map(r => r.year), 2026, ...(editItem.year ? [editItem.year] : [])])).map(Number).sort((a,b)=>a-b).map(y => <option key={y} value={y}>{y}</option>)}
                      </select>
                    </div>
                  </div>
                  <div style={S.field}>
                    <label style={S.fieldLabel}>Due Dates (click months)</label>
                    <div style={{display:'flex',flexWrap:'wrap',gap:'6px'}}>
                      {months.map(m => (
                        <button key={m} onClick={() => toggleDueDate(m)}
                          style={{...S.monthPicker, background: editItem.dueDates?.includes(m) ? '#F3C036' : 'rgba(255,255,255,0.05)', color: editItem.dueDates?.includes(m) ? '#371E54' : 'var(--text-secondary)'}}>
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div style={S.field}>
                    <label style={S.fieldLabel}>Description</label>
                    <textarea style={{...S.fieldInput,minHeight:'80px',resize:'vertical'}} value={editItem.description || ''} onChange={e => setEditItem({...editItem, description: e.target.value})} placeholder="Optional description" />
                  </div>
                </>
              )}

              {(formType === 'create-user' || formType === 'edit-user') && (
                <>
                  <div style={S.field}>
                    <label style={S.fieldLabel}>Full Name *</label>
                    <input style={S.fieldInput} value={editItem.name || ''} onChange={e => setEditItem({...editItem, name: e.target.value})} placeholder="e.g. Ahmed Al-Rashid" />
                  </div>
                  <div style={S.field}>
                    <label style={S.fieldLabel}>Email *</label>
                    <input style={S.fieldInput} type="email" value={editItem.email || ''} onChange={e => setEditItem({...editItem, email: e.target.value})} placeholder="e.g. ahmed@aljfinance.com" />
                  </div>
                  <div style={S.field}>
                    <label style={S.fieldLabel}>{formType === 'create-user' ? 'Password *' : 'New Password (leave blank to keep current)'}</label>
                    <div style={{position:'relative'}}>
                      <input style={S.fieldInput} type={editItem._showPass ? 'text' : 'password'} value={editItem.password || ''} onChange={e => setEditItem({...editItem, password: e.target.value})} placeholder={formType === 'edit-user' ? 'Enter new password or leave blank' : 'Enter password'} />
                      <button type="button" onClick={() => setEditItem({...editItem, _showPass: !editItem._showPass})} style={{position:'absolute',right:10,top:'50%',transform:'translateY(-50%)',background:'none',border:'none',color:'var(--text-light)',cursor:'pointer',fontSize:16,padding:'4px 6px',lineHeight:1}}>{editItem._showPass ? '🙈' : '👁️'}</button>
                    </div>
                    {formType === 'edit-user' && editItem.plain_password && (
                      <div style={{marginTop:6,padding:'8px 12px',background:'rgba(243,192,54,0.1)',border:'1px solid rgba(243,192,54,0.2)',borderRadius:6,fontSize:12,color:'#F3C036',display:'flex',alignItems:'center',gap:8}}>
                        <span>🔑 Current password:</span>
                        <code style={{background:'rgba(0,0,0,0.3)',padding:'2px 8px',borderRadius:4,fontFamily:'monospace',fontSize:13,letterSpacing:0.5}}>{editItem.plain_password}</code>
                      </div>
                    )}
                  </div>
                  <div style={S.fieldRow}>
                    <div style={S.field}>
                      <label style={S.fieldLabel}>Role *</label>
                      <select style={S.fieldInput} value={editItem.role || 'viewer'} onChange={e => setEditItem({...editItem, role: e.target.value})}>
                        {roleOptions.map(r => <option key={r} value={r}>{r}</option>)}
                      </select>
                    </div>
                    <div style={S.field}>
                      <label style={S.fieldLabel}>Function</label>
                      <select style={S.fieldInput} value={editItem.function || 'OP'} onChange={e => setEditItem({...editItem, function: e.target.value})}>
                        {['OP','D&C','T&A','OD','Com&Bn','SBM','ALL'].map(f => <option key={f} value={f}>{f}</option>)}
                      </select>
                    </div>
                  </div>

                  {/* ACCESS MGMT — Module access (edit mode only). New users
                      get access from their function on create; manual grants
                      come after the user exists. */}
                  {formType === 'edit-user' && (
                    <div style={S.field}>
                      <label style={S.fieldLabel}>Module access</label>
                      <div style={SA.wrap}>
                        {accessLoading && <div style={SA.note}>Loading access…</div>}
                        {accessError && <div style={SA.errNote}>{accessError}</div>}
                        {!accessLoading && !accessError && accessRows.length === 0 && (
                          <div style={SA.note}>No module access yet. Add one below, or set a function that auto-maps.</div>
                        )}
                        {!accessLoading && accessRows.map((r) => (
                          <div key={r.module_id} style={SA.row}>
                            <div style={SA.rowLeft}>
                              <span style={SA.moduleName}>{r.module_name || r.module_code}</span>
                              <span style={SA.level}>{r.access_level}</span>
                              <span style={{...SA.badge, ...(r.source === 'manual' ? SA.badgeManual : SA.badgeAuto)}}>{r.source}</span>
                            </div>
                            <button
                              type="button"
                              style={SA.removeBtn}
                              title="Remove access"
                              onClick={() => handleRevokeAccess(r.module_id)}
                            >
                              ✕
                            </button>
                          </div>
                        ))}

                        {/* Add access control */}
                        <div style={{...SA.addRow, ...(isMobile ? SA.addRowMobile : {})}}>
                          <select
                            style={{...S.fieldInput, ...SA.addSelect}}
                            value={grantModuleId}
                            onChange={(e) => setGrantModuleId(e.target.value)}
                          >
                            <option value="">Add module…</option>
                            {allModules
                              .filter((m) => !accessRows.some((r) => r.module_id === m.id))
                              .map((m) => <option key={m.id} value={m.id}>{m.name || m.code}</option>)}
                          </select>
                          <select
                            style={{...S.fieldInput, ...SA.addLevel}}
                            value={grantLevel}
                            onChange={(e) => setGrantLevel(e.target.value)}
                          >
                            <option value="viewer">viewer</option>
                            <option value="owner">owner</option>
                          </select>
                          <button
                            type="button"
                            style={{...SA.addBtn, ...(isMobile ? SA.addBtnMobile : {}), opacity: (!grantModuleId || grantBusy) ? 0.5 : 1}}
                            onClick={handleGrantAccess}
                            disabled={!grantModuleId || grantBusy}
                          >
                            {grantBusy ? 'Adding…' : 'Add'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
            <div style={S.modalFooter}>
              <button onClick={closeForm} style={S.cancelBtn}>Cancel</button>
              <button onClick={formType.includes('activity') ? handleSaveActivity : handleSaveUser} disabled={loading}
                style={{...S.saveBtn, opacity: loading ? 0.7 : 1}}>
                {loading ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function getOwnerClass(owner) {
  const map = {OP:'op','D&C':'dc','T&A':'ta',OD:'od','Com&Bn':'cb',SBM:'sbm',ALL:'all','T&A/D&C':'ta','OD/D&C':'od','OD/SBM':'od','OD/Com&Bn':'od'};
  return map[owner] || 'all';
}

// Section 6.6 Function → Module auto-mapping (DISPLAY-ONLY, derived from
// the user's function; mirrors backend FUNCTION_TO_MODULE_MAP). Functions
// that don't auto-map (OD, Com&Bn, ALL, multi like 'T&A/D&C', or blank)
// render as manual-assign. This is a read-only hint — the actual grant is
// written by autoAssignModuleForUser on the backend at create/update.
function moduleAccessFromFunction(fn) {
  const map = { OP: 'HR Operations', 'T&A': 'Talent Acquisition', 'D&C': 'L&D', SBM: 'HR Systems' };
  return map[fn] || '— none (manual)';
}

// Styles
const S = {
  tabs: { display:'flex', gap:'4px', marginBottom:'24px', background:'var(--bg-card)', padding:'4px', borderRadius:'12px', border:'1px solid var(--border-color)', width:'fit-content' },
  // MOBILE FIX: 2×2 grid, full-width, all 4 tabs visible — no horizontal scroll.
  tabsMobile: { display:'grid', gridTemplateColumns:'1fr 1fr', gap:'4px', marginBottom:'20px', background:'var(--bg-card)', padding:'4px', borderRadius:'12px', border:'1px solid var(--border-color)', width:'100%' },
  tab: { padding:'10px 24px', background:'transparent', border:'none', borderRadius:'8px', fontFamily:'Inter,sans-serif', fontSize:'14px', fontWeight:600, color:'var(--text-secondary)', cursor:'pointer', transition:'all 0.15s ease', display:'flex', alignItems:'center', gap:'8px' },
  // MOBILE FIX: tighter padding, 13px font, ≥40px tap target, centered.
  tabMobile: { padding:'10px 12px', fontSize:'13px', minHeight:40, justifyContent:'center', gap:'6px' },
  // MOBILE FIX: header stacks — brand+title, then actions row wrapping below.
  headerMobile: { flexDirection:'column', alignItems:'stretch', gap:'12px' },
  headerLeftMobile: { display:'flex', alignItems:'center', justifyContent:'space-between', gap:'10px', flexWrap:'wrap' },
  headerRightMobile: { display:'flex', alignItems:'center', gap:'8px', width:'100%', flexWrap:'wrap' },
  tabActive: { background:'linear-gradient(135deg, #ec4899 0%, #a855f7 100%)', color:'#fff' },
  message: { padding:'12px 20px', borderRadius:'12px', border:'1px solid', marginBottom:'16px', fontSize:'14px', fontWeight:500, display:'flex', alignItems:'center', gap:'8px' },
  logoutBtn: { padding:'8px 16px', background:'rgba(239,68,68,0.1)', border:'1px solid rgba(239,68,68,0.3)', borderRadius:'8px', color:'#ef4444', fontFamily:'Inter,sans-serif', fontSize:'13px', fontWeight:600, cursor:'pointer' },
  statusSelect: { padding:'6px 8px', background:'#2d1f42', border:'1px solid var(--border-color)', borderRadius:'6px', color:'#ffffff', fontFamily:'Inter,sans-serif', fontSize:'12px', cursor:'pointer' },
  monthTag: { display:'inline-flex', alignItems:'center', justifyContent:'center', width:'22px', height:'22px', borderRadius:'4px', fontSize:'10px', fontWeight:700 },
  monthDot: { display:'inline-block', width:'22px', height:'22px' },
  editBtn: { padding:'4px 8px', background:'rgba(59,130,246,0.1)', border:'1px solid rgba(59,130,246,0.3)', borderRadius:'6px', cursor:'pointer', fontSize:'14px' },
  deleteBtn: { padding:'4px 8px', background:'rgba(239,68,68,0.1)', border:'1px solid rgba(239,68,68,0.3)', borderRadius:'6px', cursor:'pointer', fontSize:'14px' },
  roleBadge: { padding:'4px 12px', borderRadius:'20px', fontSize:'12px', fontWeight:600, textTransform:'uppercase' },
  overlay: { position:'fixed', top:0, left:0, right:0, bottom:0, background:'rgba(0,0,0,0.7)', backdropFilter:'blur(4px)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:'20px' },
  modal: { width:'100%', maxWidth:'560px', maxHeight:'90vh', background:'var(--bg-solid)', borderRadius:'16px', border:'1px solid var(--border-color)', overflow:'hidden', display:'flex', flexDirection:'column' },
  modalHeader: { display:'flex', justifyContent:'space-between', alignItems:'center', padding:'20px 24px', borderBottom:'1px solid var(--border-color)', background:'linear-gradient(135deg, #371E54 0%, #4a2970 100%)' },
  closeBtn: { width:'32px', height:'32px', display:'flex', alignItems:'center', justifyContent:'center', background:'rgba(255,255,255,0.1)', border:'none', borderRadius:'8px', color:'#fff', fontSize:'16px', cursor:'pointer' },
  modalBody: { padding:'24px', overflowY:'auto', display:'flex', flexDirection:'column', gap:'16px' },
  modalFooter: { display:'flex', justifyContent:'flex-end', gap:'12px', padding:'16px 24px', borderTop:'1px solid var(--border-color)' },
  field: { display:'flex', flexDirection:'column', gap:'6px', flex:1 },
  fieldRow: { display:'flex', gap:'16px' },
  fieldLabel: { color:'var(--text-secondary)', fontSize:'13px', fontWeight:600 },
  fieldInput: { width:'100%', padding:'12px 16px', background:'#2d1f42', border:'1px solid var(--border-color)', borderRadius:'10px', fontFamily:'Inter,sans-serif', fontSize:'14px', color:'#ffffff', outline:'none', boxSizing:'border-box' },
  monthPicker: { padding:'6px 12px', borderRadius:'8px', border:'1px solid var(--border-color)', fontFamily:'Inter,sans-serif', fontSize:'12px', fontWeight:600, cursor:'pointer', transition:'all 0.15s ease' },
  cancelBtn: { padding:'10px 24px', background:'var(--bg-input)', border:'1px solid var(--border-color)', borderRadius:'8px', fontFamily:'Inter,sans-serif', fontSize:'14px', fontWeight:600, color:'var(--text-secondary)', cursor:'pointer' },
  saveBtn: { padding:'10px 24px', background:'linear-gradient(135deg, #ec4899 0%, #a855f7 100%)', border:'none', borderRadius:'8px', fontFamily:'Inter,sans-serif', fontSize:'14px', fontWeight:600, color:'#fff', cursor:'pointer', boxShadow:'0 4px 20px rgba(236,72,153,0.3)' },
  adminFilter: { padding:'8px 12px', background:'#2d1f42', border:'1px solid var(--border-color)', borderRadius:'8px', fontFamily:'Inter,sans-serif', fontSize:'13px', color:'#ffffff', outline:'none' },
};

// ACCESS MGMT — styles for the Module access section in the Edit User modal.
const SA = {
  wrap: {
    display:'flex', flexDirection:'column', gap:8,
    padding:'12px', background:'rgba(0,0,0,0.2)',
    border:'1px solid var(--border-color)', borderRadius:8,
  },
  note: { fontSize:12, color:'var(--text-light)', fontStyle:'italic' },
  errNote: { fontSize:12, color:'#fca5a5' },
  row: {
    display:'flex', alignItems:'center', justifyContent:'space-between', gap:10,
    padding:'8px 10px', background:'rgba(255,255,255,0.04)',
    border:'1px solid rgba(255,255,255,0.08)', borderRadius:6,
  },
  rowLeft: { display:'flex', alignItems:'center', gap:8, flexWrap:'wrap', minWidth:0 },
  moduleName: { fontSize:13, fontWeight:600, color:'#fff' },
  level: { fontSize:11, color:'var(--text-secondary)', textTransform:'uppercase', letterSpacing:'0.4px' },
  badge: {
    fontSize:9.5, fontWeight:700, letterSpacing:'0.6px', textTransform:'uppercase',
    padding:'2px 7px', borderRadius:4,
  },
  badgeAuto: { background:'rgba(168,136,190,0.18)', color:'#c4b5fd' },
  badgeManual: { background:'rgba(243,192,54,0.18)', color:'#F3C036' },
  removeBtn: {
    flexShrink:0, width:26, height:26, borderRadius:6,
    background:'rgba(239,68,68,0.10)', border:'1px solid rgba(239,68,68,0.3)',
    color:'#fca5a5', cursor:'pointer', fontSize:12, lineHeight:1,
    display:'inline-flex', alignItems:'center', justifyContent:'center',
  },
  addRow: { display:'flex', gap:8, alignItems:'center', marginTop:4 },
  addRowMobile: { flexDirection:'column', alignItems:'stretch' },
  addSelect: { flex:2, minWidth:0 },
  addLevel: { flex:1, minWidth:0 },
  addBtn: {
    flexShrink:0, padding:'10px 18px', borderRadius:8,
    background:'linear-gradient(135deg, #ec4899 0%, #a855f7 100%)',
    border:'none', color:'#fff', fontFamily:'Inter,sans-serif',
    fontSize:13, fontWeight:600, cursor:'pointer',
  },
  addBtnMobile: { width:'100%', minHeight:44 },
};

export default AdminPage;
