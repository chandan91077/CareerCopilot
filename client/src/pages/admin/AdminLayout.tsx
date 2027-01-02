import { Component, ReactNode, FormEvent, useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useOutletContext } from 'react-router-dom';
import { ArrowLeft, AudioLines, History, LayoutDashboard, LogOut, Moon, RefreshCw, ShieldCheck, SlidersHorizontal, Sun, Users } from 'lucide-react';
import api from '../../services/api';
import './admin.css';

export interface Session { id: string; email: string; owner: boolean }
export interface Activity { _id: string; adminEmail: string; action: string; details?: string; createdAt: string }
export const useAdmin = () => useOutletContext<{ session: Session; base: string }>();
const incompatible = 'Unexpected admin data. Check the API URL and deploy the latest server build.';
export function failure(e: any): string {
  const message = e?.response?.data?.message;
  return typeof message === 'string' && message ? message : 'The server could not be reached. Try again.';
}

// A stale server or SPA rewrite may return an older JSON shape or HTML with HTTP 200.
function validResponse(path: string, data: any): boolean {
  const text = (v: unknown) => typeof v === 'string';
  const number = Number.isFinite;
  switch (path.split('?')[0]) {
    case 'session':
      return text(data?.id) && !!data.id && text(data.email) && !!data.email && typeof data.owner === 'boolean';
    case 'analytics':
      return Array.isArray(data?.plans) && data.plans.every((p: any) => number(p?.count) && number(p.suspended))
        && Array.isArray(data.months) && data.months.every((m: any) => text(m?.date) && number(m.count))
        && Array.isArray(data.payments) && data.payments.every((p: any) => text(p?._id) && number(p.amount))
        && number(data.interviews);
    case 'users':
      return Array.isArray(data?.users) && data.users.every((u: any) => text(u?.id) && text(u.email))
        && number(data.total) && number(data.page) && number(data.limit) && data.limit > 0;
    case 'users/counts':
      return ['total', 'active', 'suspended', 'unverified', 'archived'].every(key => number(data?.[key]));
    case 'prompts':
      return Array.isArray(data) && data.every(p => text(p?.key) && text(p.name) && text(p.content));
    case 'logs':
      return Array.isArray(data) && data.every(item => text(item?.action));
    default:
      return false;
  }
}
export const date = (value: string) => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
export const initials = (email: string) => typeof email === 'string' && email ? email.split('@')[0].slice(0, 2).toUpperCase() : '?';
export { api };

export function useResource<T>(path: string) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ path: string; data?: T; error?: string }>();
  const reload = useCallback(() => { setResult(undefined); setVersion(v => v + 1); }, []);
  useEffect(() => {
    const abort = new AbortController();
    api.get<T>('/admin/' + path, { signal: abort.signal, timeout: 30000 }).then(({ data }) => {
      if (!abort.signal.aborted) setResult(validResponse(path, data) ? { path, data } : { path, error: incompatible });
    }).catch(e => {
      if (!abort.signal.aborted) setResult({ path, error: failure(e) });
    });
    return () => abort.abort();
  }, [path, version]);
  return { ...(result?.path === path ? result : {}), reload };
}

export function State({ error, reload }: { error?: string; reload: () => void }) {
  return <div className="ad-empty" role={error ? 'alert' : 'status'}>
    {error || 'Loading…'}{error && <button onClick={reload}><RefreshCw/>Try again</button>}
  </div>;
}

export function PageTitle({ title, subtitle, reload }: { title: string; subtitle: string; reload: () => void }) {
  return <header className="ad-heading"><div><h1>{title}</h1><p>{subtitle}</p></div>
    <button onClick={reload} aria-label="Refresh page"><RefreshCw/><span>Refresh</span></button></header>;
}

const sections = [
  { route: '', name: 'Overview', icon: LayoutDashboard },
  { route: '/users', name: 'Users', icon: Users },
  { route: '/prompts', name: 'AI prompts', icon: SlidersHorizontal },
  { route: '/activity', name: 'Activity', icon: History },
];

// Keep navigation and sign-out available if one page fails to render.
class AdminPageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <State error="This page could not be displayed." reload={() => this.setState({ failed: false })}/>
      : this.props.children;
  }
}

export default function AdminLayout({ standalone = false }: { standalone?: boolean }) {
  const { pathname } = useLocation();
  const base = standalone ? '' : '/admin';
  const home = standalone ? import.meta.env.VITE_MAIN_APP_URL || (import.meta.env.DEV ? 'http://localhost:5173' : '') : '';
  const [session, setSession] = useState<Session>();
  const [busy, setBusy] = useState(!!localStorage.getItem('token'));
  const [error, setError] = useState('');
  const [dark, setDark] = useState(localStorage.getItem('theme') === 'dark');
  const check = useCallback(async (signal?: AbortSignal) => {
    if (!localStorage.getItem('token')) { setSession(undefined); setBusy(false); return; }
    try {
      const { data } = await api.get<Session>('/admin/session', { signal, timeout: 30000 });
      if (!signal?.aborted) {
        if (!validResponse('session', data)) { setSession(undefined); setError(incompatible); return; }
        setSession(data); setError('');
      }
    } catch (e) {
      if (!signal?.aborted) { setSession(undefined); setError(failure(e)); }
    } finally { if (!signal?.aborted) setBusy(false); }
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    const verify = () => void check(ctrl.signal);
    verify();
    window.addEventListener('focus', verify);
    return () => { ctrl.abort(); window.removeEventListener('focus', verify); };
  }, [check]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      const { data } = await api.post('/auth/login', { email: String(form.get('email')).trim(), password: form.get('password') });
      if (data.user?.role !== 'admin') { setError('This account has no admin access.'); return; }
      localStorage.setItem('token', data.token);
      localStorage.setItem('refreshToken', data.refreshToken);
      localStorage.setItem('user', JSON.stringify(data.user));
      await check();
    } catch (e) { setError(failure(e)); }
    finally { setBusy(false); }
  }

  function logout() {
    for (const key of ['user', 'token', 'refreshToken']) localStorage.removeItem(key);
    window.location.replace(base || '/');
  }
  const brand = <div className="ad-brand"><span><AudioLines/></span>CareerCopilot</div>;
  const accountLink = (!standalone || home) && <a className="ad-back" href={home + '/dashboard'}><ArrowLeft/>Back to workspace</a>;
  return <div className="ad-root" data-dark={dark}>
    {!session ? <div className="ad-gate"><form className="ad-card" onSubmit={login}>
      {brand}<h1>Admin sign in</h1>
      {error && <p role="alert">{error}</p>}
      {busy ? <p role="status">Checking access…</p> : <>
        <label>Email<input name="email" type="email" autoComplete="username" required/></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required/></label>
        <button className="ad-primary" type="submit">Sign in</button>
        {error && localStorage.getItem('token') && <button type="button" onClick={() => check()}>Retry access check</button>}
        {accountLink}
      </>}
    </form></div> : <div className="ad-shell">
      <aside>{brand}
        <div className="ad-section">Administration</div>
        <nav>{sections.map(({ route, icon: Icon, name }) =>
          <NavLink key={route} to={base + route || '/'} end><Icon/>{name}</NavLink>)}</nav>
        <div className="ad-bottom">{accountLink}
          <button onClick={() => { setDark(!dark); localStorage.setItem('theme', dark ? 'light' : 'dark'); }}>
            {dark ? <Sun/> : <Moon/>}{dark ? 'Light' : 'Dark'} mode</button>
          <button onClick={logout}><LogOut/>Sign out</button>
        </div>
      </aside>
      <div className="ad-work">
        <div className="ad-top"><div><ShieldCheck/>Admin console</div>
          <span className="ad-badge violet">{session.owner ? 'Owner' : 'Admin'}</span>
          <span title={session.email} className="ad-email">{session.email}</span>
          <span className="ad-avatar">{initials(session.email)}</span>
          <button aria-label="Sign out" onClick={logout}><LogOut/></button>
        </div>
        <main><AdminPageBoundary key={pathname}><Outlet context={{ session, base }}/></AdminPageBoundary></main>
      </div>
    </div>}
  </div>;
}

export function ActivityList({ entries }: { entries: Activity[] }) {
  if (!entries.length) return <div className="ad-empty">No admin changes recorded yet.</div>;
  return <div>{entries.map(item => <div className="ad-event" key={item._id}>
    <div className="ad-avatar">{initials(item.adminEmail)}</div>
    <div><b>{item.action}</b>{typeof item.details === 'string' && item.details && <span> · {item.details}</span>}
      <small>{typeof item.adminEmail === 'string' && item.adminEmail || 'Unknown administrator'}</small></div>
     {!!Date.parse(item.createdAt) && <time>{date(item.createdAt)}<small>{new Date(item.createdAt).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</small></time>}
  </div>)}</div>;
}

export function AdminActivity() {
  const { data, error, reload } = useResource<Activity[]>('logs');
  return <><PageTitle title="Activity" subtitle="The 100 most recent admin changes." reload={reload}/>
    <section className="ad-card">{data ? <ActivityList entries={data}/> : <State error={error} reload={reload}/>}</section></>;
}
