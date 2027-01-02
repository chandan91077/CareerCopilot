import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import DashboardLayout from './components/layout/DashboardLayout';

import Landing from './pages/Landing';
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import Dashboard from './pages/Dashboard';
import Settings from './pages/Settings';

import AdminLayout, { AdminActivity } from './pages/admin/AdminLayout';
import AdminDashboard from './pages/admin/AdminDashboard';
import AdminUserMgmt from './pages/admin/AdminUserMgmt';
import AdminPrompts from './pages/admin/AdminPrompts';

// Keep capture, signalling and assistant code out of the production website.
// A browser visiting the local renderer also needs to pass the preload check.
const desktop = import.meta.env.MODE === 'desktop' && (window as any).electronAPI;
const AssistantOverlay = import.meta.env.MODE === 'desktop'
  ? React.lazy(() => import('./pages/AssistantOverlay')) : null;
const ScreenShareViewer = import.meta.env.MODE === 'desktop'
  ? React.lazy(() => import('./pages/ScreenShareViewer')) : null;

// Private Route Guard
interface PrivateRouteProps {
  children: React.ReactNode;
}

const PrivateRoute = ({ children }: PrivateRouteProps) => {
  const token = localStorage.getItem('token');
  return token ? <>{children}</> : <Navigate to="/login" replace />;
};

export default function App() {
  const [sessionReady, setSessionReady] = React.useState(!desktop);

  // Resolve the saved desktop session before PrivateRoute decides whether
  // to redirect. A competing /login redirect can leave /assistant empty.
  React.useEffect(() => {
    if (!desktop) return;
    document.body.classList.add('electron-body');
    let cancelled = false;
    async function restoreSession() {
      try {
        if (!localStorage.getItem('token')) {
          const stored = await desktop.getStoredAuth?.();
          if (!cancelled && stored?.token) {
            localStorage.setItem('token', stored.token);
            if (stored.refreshToken) localStorage.setItem('refreshToken', stored.refreshToken);
            if (stored.user) localStorage.setItem('user', JSON.stringify(stored.user));
          }
        }
      } catch (error) {
        console.warn('[APP] Could not restore desktop login', error);
      } finally {
        if (!cancelled) setSessionReady(true);
      }
    }
    void restoreSession();
    return () => { cancelled = true; };
  }, [desktop]);

  if (!sessionReady) return null;
  return (
    <Router>
      <Routes>
        {/* Public Landing Page */}
        <Route path="/" element={<Landing />} />

        {/* Public Auth Routes */}
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />

        {desktop && AssistantOverlay && ScreenShareViewer ? <>
          <Route path="/assistant" element={
            <PrivateRoute><React.Suspense fallback={null}><AssistantOverlay /></React.Suspense></PrivateRoute>
          } />
          <Route path="/screen-share" element={<Navigate to="/assistant?share=1" replace />} />
          <Route path="/screen-share/view" element={
            <PrivateRoute><React.Suspense fallback={null}><ScreenShareViewer /></React.Suspense></PrivateRoute>
          } />
          <Route path="/dashboard" element={<Navigate to="/assistant" replace />} />
        </> : <>
          <Route path="/dashboard" element={
            <PrivateRoute><DashboardLayout><Dashboard /></DashboardLayout></PrivateRoute>
          } />
          {/* Accept returns from an existing checkout without exposing a checkout page. */}
          <Route path="/subscription" element={
            <PrivateRoute><DashboardLayout><Dashboard paymentReturn /></DashboardLayout></PrivateRoute>
          } />
        </>}
        <Route path="/settings" element={
          <PrivateRoute>
            <DashboardLayout><Settings/></DashboardLayout>
          </PrivateRoute>
        }/>
        <Route path="/admin" element={<AdminLayout/>}>
          <Route index element={<AdminDashboard/>}/>
          <Route path="users" element={<AdminUserMgmt/>}/>
          <Route path="prompts" element={<AdminPrompts/>}/>
          <Route path="activity" element={<AdminActivity/>}/>
        </Route>
        {/* Catch-all Redirect */}
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Router>
  );
}
