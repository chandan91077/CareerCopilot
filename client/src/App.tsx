import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import DashboardLayout from './components/layout/DashboardLayout';

import Landing from './pages/Landing';
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import Dashboard from './pages/Dashboard';
import AssistantOverlay from './pages/AssistantOverlay';
import Subscription from './pages/Subscription';
import Settings from './pages/Settings';
import ScreenShareViewer from './pages/ScreenShareViewer';

import AdminLayout from './pages/admin/AdminLayout';
import AdminDashboard from './pages/admin/AdminDashboard';
import AdminUserMgmt from './pages/admin/AdminUserMgmt';
import AdminPrompts from './pages/admin/AdminPrompts';

// Private Route Guard
interface PrivateRouteProps {
  children: React.ReactNode;
}

const PrivateRoute = ({ children }: PrivateRouteProps) => {
  const token = localStorage.getItem('token');
  return token ? <>{children}</> : <Navigate to="/login" replace />;
};

export default function App() {
  const desktop = (window as any).electronAPI;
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

        {/* Private Dashboard Module Routes */}
        <Route
          path="/dashboard"
          element={desktop ? <Navigate to="/assistant" replace /> :
            <PrivateRoute>
              <DashboardLayout>
                <Dashboard />
              </DashboardLayout>
            </PrivateRoute>
          }
        />
        <Route
          path="/assistant"
          element={
            <PrivateRoute>
              <AssistantOverlay />
            </PrivateRoute>
          }
        />
        <Route
          path="/subscription"
          element={
            <PrivateRoute>
              <DashboardLayout>
                <Subscription />
              </DashboardLayout>
            </PrivateRoute>
          }
        />
        <Route
          path="/screen-share"
          element={<Navigate to="/assistant?share=1" replace />}
        />
        <Route
          path="/screen-share/view"
          element={
            <PrivateRoute>
              <DashboardLayout>
                <ScreenShareViewer />
              </DashboardLayout>
            </PrivateRoute>
          }
        />
        {/* Integrated Admin Panel Routes */}
        <Route
          path="/admin"
          element={
            <PrivateRoute>
              <AdminLayout>
                <AdminDashboard />
              </AdminLayout>
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/users"
          element={
            <PrivateRoute>
              <AdminLayout>
                <AdminUserMgmt />
              </AdminLayout>
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/prompts"
          element={
            <PrivateRoute>
              <AdminLayout>
                <AdminPrompts />
              </AdminLayout>
            </PrivateRoute>
          }
        />
        {/* Catch-all Redirect */}
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Router>
  );
}
