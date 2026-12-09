import React, { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import AdminPage from './pages/AdminPage';
import HubPage from './pages/HubPage';
import WorkflowInbox from './pages/WorkflowInbox';
import CompositeDashboard from './pages/CompositeDashboard';
import HROpsPage from './pages/HROpsPage';
import ModuleEntryPreview from './pages/ModuleEntryPreview';
import ModuleSnapshotPreview from './pages/ModuleSnapshotPreview';
import DesignerPreview from './pages/DesignerPreview';
import SnapshotDesigner from './pages/SnapshotDesigner';
import ModulePage from './pages/ModulePage';

function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const savedUser = localStorage.getItem('hcd_user');
    const savedToken = localStorage.getItem('hcd_token');
    if (savedUser && savedToken) {
      try {
        setUser(JSON.parse(savedUser));
      } catch (e) {
        localStorage.removeItem('hcd_user');
        localStorage.removeItem('hcd_token');
      }
    }
    setLoading(false);
  }, []);

  const handleLogout = () => {
    localStorage.removeItem('hcd_token');
    localStorage.removeItem('hcd_user');
    localStorage.removeItem('hcd_permissions');
    localStorage.removeItem('hcd_my_dashboard_access');
    setUser(null);
  };

  if (loading) {
    return (
      <div style={styles.loading}>
        <div style={styles.spinner} />
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  const isAdmin = user && (user.role === 'admin' || user.role === 'Admin');

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={user ? <Navigate to="/hub" /> : <LoginPage setUser={setUser} />} />
        <Route path="/dashboard" element={user ? <DashboardPage user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        <Route path="/admin" element={isAdmin ? <AdminPage user={user} onLogout={handleLogout} /> : <Navigate to={user ? "/hub" : "/login"} />} />
        {/* HUB — Phase 1. Both /hub (Level 1) and /hub/:categoryId (Level 2)
            served by the same HubPage component (Rule 13 #1, #7).
            Phase 7 CUTOVER (done): login + the logged-in redirects now land on
            /hub. The /dashboard route and the Annual Plan page are UNCHANGED
            (Rule 9) — the Annual Plan tile on the Hub opens /dashboard as before. */}
        <Route path="/hub" element={user ? <HubPage user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        {/* Round 2b — My Inbox (workflow review chain + audit trail), any authed user. */}
        <Route path="/hub/inbox" element={user ? <WorkflowInbox user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        {/* Phase 6.5-a — Composite View (stacked module snapshots), any authed user. */}
        <Route path="/hub/composite" element={user ? <CompositeDashboard user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        <Route path="/hub/:categoryId" element={user ? <HubPage user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        {/* HR OPERATIONS MODULE — CUTOVER (Rule 9/10). HR_OPS now routes through
            the generic ModulePage (engine entry = builder-editable) like TA/L&D/
            HR_SYS; its Snapshot tab still renders the bespoke HROpsSnapshot
            (ModulePage special-cases HR_OPS). The 4 explicit HROpsPage routes
            below are COMMENTED OUT as a one-step ROLLBACK — un-comment them to
            instantly restore the original bespoke HROpsPage (it + HROpsSnapshot/
            HROpsDataEntry/hrOpsFields remain in the repo, untouched).
              /hub/dashboards/HR_OPS[/:view[/...]] → ModulePage (generic) now.
            Year floored to SYSTEM_START_YEAR (2026) in config/hrOpsFields.js. */}
        {/* ROLLBACK: un-comment these 4 lines to restore the bespoke HROpsPage.
        <Route path="/hub/dashboards/HR_OPS" element={user ? <HROpsPage user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        <Route path="/hub/dashboards/HR_OPS/:view" element={user ? <HROpsPage user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        <Route path="/hub/dashboards/HR_OPS/entry/:year/:month" element={user ? <HROpsPage user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        <Route path="/hub/dashboards/HR_OPS/snapshot/:year/:month" element={user ? <HROpsPage user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        */}
        {/* MODULE ENGINE Step 2b-2 — additive generic-renderer PREVIEW route.
            Renders ModuleDataEntry (config-driven) side by side with the live
            entry above. Reuses the same submission + save so data is shared.
            Path is under /hub/preview/* (NOT /hub/dashboards/HR_OPS/*) to
            avoid being shadowed by the live '/hub/dashboards/HR_OPS/:view'
            route — React Router v6 ranks the static 'HR_OPS' segment above a
            ':moduleCode' param, which would otherwise catch 'entry-v2' as a
            :view. Live routes above are untouched. Preview URL for HR Ops:
            /hub/preview/HR_OPS/entry-v2 */}
        <Route path="/hub/preview/:moduleCode/entry-v2" element={user ? <ModuleEntryPreview user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        {/* MODULE ENGINE Step B5-1 — additive generic-snapshot PREVIEW route.
            Read-only published view rendered from DB structure + published data.
            Same /hub/preview/* namespace (avoids the HR_OPS/:view capture). The
            live HROpsSnapshot + /hub/dashboards/HR_OPS/snapshot are untouched. */}
        <Route path="/hub/preview/:moduleCode/snapshot-v2" element={user ? <ModuleSnapshotPreview user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        {/* SNAPSHOT DESIGNER Y-1 — view a saved layout config (config-driven
            renderer) against real published data. Additive preview; does NOT
            touch live module routes or bespoke snapshots. */}
        <Route path="/hub/preview/:moduleCode/designer-v1" element={user ? <DesignerPreview user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        {/* SNAPSHOT DESIGNER Y-2a — admin 3-pane layout editor. Admin-gated
            inside the component (non-admin → Admin link). Edits snapshot_layouts
            only; live snapshots stay bespoke until the Y-3 mode flip. */}
        <Route path="/hub/admin/designer/:moduleCode" element={user ? <SnapshotDesigner user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        {/* B6/TA-3 — generic LIVE module page (Data Entry | Snapshot) for engine
            modules (TA / L&D / HR_SYS). Declared AFTER the explicit HR_OPS
            routes so React Router v6's static-over-param ranking keeps HR_OPS
            on HROpsPage; ':moduleCode' only catches the other modules. */}
        <Route path="/hub/dashboards/:moduleCode" element={user ? <ModulePage user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        <Route path="/hub/dashboards/:moduleCode/:view" element={user ? <ModulePage user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        <Route path="/hub/dashboards/:moduleCode/:view/:year/:month" element={user ? <ModulePage user={user} onLogout={handleLogout} /> : <Navigate to="/login" />} />
        <Route path="*" element={<Navigate to={user ? "/hub" : "/login"} />} />
      </Routes>
    </BrowserRouter>
  );
}

const styles = {
  loading: {
    minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'linear-gradient(135deg, #1a1028 0%, #2d1f42 30%, #3d2856 60%, #4a3265 100%)',
  },
  spinner: {
    width: 40, height: 40, border: '4px solid rgba(255,255,255,0.1)',
    borderTopColor: '#F3C036', borderRadius: '50%', animation: 'spin 0.8s linear infinite',
  },
};

export default App;
