import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import AdminLayout, { AdminActivity } from './components/layout/AdminLayout';
import AdminDashboard from './pages/AdminDashboard';
import AdminUserMgmt from './pages/AdminUserMgmt';
import AdminPrompts from './pages/AdminPrompts';

export default function App() {
  return <BrowserRouter>
    <Routes>
      <Route path="/" element={<AdminLayout standalone/>}>
        <Route index element={<AdminDashboard/>}/>
        <Route path="users" element={<AdminUserMgmt/>}/>
        <Route path="prompts" element={<AdminPrompts/>}/>
        <Route path="activity" element={<AdminActivity/>}/>
        <Route path="*" element={<Navigate to="/" replace/>}/>
      </Route>
    </Routes>
  </BrowserRouter>;
}
