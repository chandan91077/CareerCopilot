import { useEffect, useState } from 'react';
import { Archive, BadgeCheck, ChevronLeft, ChevronRight, CirclePause, History, MailWarning, RotateCcw, Search, ShieldCheck, UserRoundCheck, Users, X } from 'lucide-react';
import { date, initials, PageTitle, State, useAdmin, useResource } from '../components/layout/AdminLayout';
import AccountPanel, { Account, AccountStatus, Selection } from './AccountPanel';

type Directory = { users: Account[]; total: number; limit: number; page: number };
const views = [
  { key:'total', label:'Current users', icon:Users, color:'violet' },
  { key:'active', label:'Active', icon:UserRoundCheck, color:'green' },
  { key:'suspended', label:'Suspended', icon:CirclePause, color:'red' },
  { key:'unverified', label:'Unverified', icon:MailWarning, color:'orange' },
  { key:'archived', label:'Archived', icon:Archive, color:'muted' },
] as const;
type View = typeof views[number]['key'];
const defaults = { q:'', plan:'', role:'', status:'', verification:'', page:'1', sort:'newest' };

export default function AdminUserMgmt() {
  const { session } = useAdmin();
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState(defaults);
  const [selected, select] = useState<Selection>();
  const [message, setMessage] = useState('');
  const { data, error, reload } = useResource<Directory>('users?' + new URLSearchParams(filters));
  const counts = useResource<Record<View, number>>('users/counts');
  function refresh() { reload(); counts.reload(); }
  useEffect(() => {
    const timer = setTimeout(() => setFilters(old => old.q === query.trim() ? old : { ...old, q:query.trim(), page:'1' }), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const pages = Math.max(1, Math.ceil((data?.total || 0) / (data?.limit || 20)));
  function page(n: number) { setFilters(old => ({ ...old, page:String(n) })); }
  useEffect(() => { if (data && data.page > pages) page(pages); }, [data, pages]);
  function change(field: keyof typeof defaults, value: string) {
    setFilters(old => ({ ...old, [field]:value, page:'1' }));
  }
  function switchView(view: View) {
    setQuery('');
    setFilters({ ...defaults, status:view === 'total' || view === 'unverified' ? '' : view,
      verification:view === 'unverified' ? view : '' });
  }
  function filter(field: 'plan' | 'role' | 'verification' | 'status', title: string, options: string[]) {
    return <select aria-label={'Filter by ' + field} value={filters[field]} onChange={e => change(field, e.target.value)}>
      <option value="">{title}</option>
      {options.map(option => <option key={option} value={option.toLowerCase()}>{option}</option>)}
    </select>;
  }
  const currentView = filters.status || (filters.verification === 'unverified' ? 'unverified' : 'total');
  const filtered = !!(query || filters.plan || filters.role || filters.status || filters.verification || filters.sort !== defaults.sort);
  return <>
    <PageTitle title="User management" subtitle={session.owner ? 'Manage sign-in, plans, verification and permissions.' :
      'Manage sign-in access and review account activity. Only the owner can change plans and roles.'} reload={refresh}/>
    <div className="ad-counts" role="group" aria-label="Filter users by account group">
      {views.map(({ key, label, icon:Icon, color }) => <button key={key} aria-pressed={key === currentView}
        aria-label={label} onClick={() => switchView(key)}>
        <span className={'ad-icon ' + color}><Icon/></span><span>{label}<strong>{counts.data?.[key]?.toLocaleString() ?? '—'}</strong></span>
      </button>)}
    </div>
    {counts.error && <State error={counts.error} reload={counts.reload}/>}
    {message && <div className="ad-notice" role="status">{message}<button aria-label="Dismiss" onClick={() => setMessage('')}><X/></button></div>}
    <section className="ad-card ad-directory" aria-label="User directory">
      <div className="ad-filters">
        <label><Search/><input type="search" aria-label="Search by email or account ID" placeholder="Search email or account ID" maxLength={100}
          value={query} onChange={e => setQuery(e.target.value)}/></label>
        {filter('role','All roles',['User','Admin'])}{filter('plan','All plans',['Free','Basic','Premium'])}
        {filter('status','All current',['Active','Suspended','Archived'])}{filter('verification','Any verification',['Verified','Unverified'])}
        <button disabled={!filtered} onClick={() => switchView('total')} aria-label="Clear filters" title="Clear filters"><RotateCcw/>Reset</button>
      </div>
      <div className="ad-results ad-between">
        <span aria-live="polite">{data ? data.total.toLocaleString() + (data.total === 1 ? ' account' : ' accounts') : error ? 'Accounts unavailable' : 'Loading accounts…'}</span>
        <select aria-label="Sort accounts" value={filters.sort} onChange={e => change('sort', e.target.value)}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="email">Email A–Z</option>
        </select>
      </div>
      {!data ? <State error={error} reload={reload}/> : !data.users.length ?
        <div className="ad-empty">No matching accounts.{filtered && <button onClick={() => switchView('total')}>Clear filters</button>}</div> :
        <><div className="ad-table"><table>
          <thead><tr>{['Account','Verification','Role','Plan','Status','Joined','Actions'].map(name => <th scope="col" key={name}>{name}</th>)}</tr></thead>
          <tbody>{data.users.map(user => {
            const self = session.id === user.id;
            const protectedUser = self || user.owner || (!session.owner && user.role === 'admin') || (user.archived && !session.owner);
            return <tr key={user.id}>
              <td><div className="ad-identity"><span className="ad-avatar">{initials(user.email)}</span>
                <div><b title={user.email}>{user.email}</b>{self && <small>You</small>}</div></div></td>
              <td><span className={'ad-verification ' + (user.verified ? 'verified' : 'unverified')}>
                {user.verified ? <BadgeCheck/> : <MailWarning/>}{user.verified ? 'Verified' : 'Unverified'}</span></td>
              <td>{user.owner ? 'Owner' : user.role === 'admin' ? 'Admin' : 'User'}</td>
              <td><span className={'ad-badge ' + (user.plan === 'premium' ? 'violet' : user.plan === 'basic' ? 'blue' : '')}>{user.plan}</span>{user.manual && <small>Manual</small>}</td>
              <td><AccountStatus user={user}/></td>
              <td>{date(user.createdAt)}</td>
              <td><div className="ad-row-actions">
                <button aria-label={'Activity for ' + user.email} title="View activity" onClick={() => select({ user, history:true })}><History/></button>
                <button aria-label={(protectedUser ? 'View ' : 'Manage ') + user.email} onClick={() => { select({ user, history:false }); setMessage(''); }}>
                  {protectedUser ? <><ShieldCheck/>View</> : <>Manage<ChevronRight/></>}</button>
              </div></td>
            </tr>;
          })}</tbody>
        </table></div>
        <div className="ad-pager"><span>{(data.page - 1) * data.limit + 1}–{(data.page - 1) * data.limit + data.users.length} of {data.total.toLocaleString()}</span>
          <button aria-label="Previous page" disabled={data.page <= 1} onClick={() => page(data.page - 1)}><ChevronLeft/></button>
          Page {data.page} of {pages}
          <button aria-label="Next page" disabled={data.page >= pages} onClick={() => page(data.page + 1)}><ChevronRight/></button></div></>}
    </section>
    {selected && <AccountPanel {...selected} close={() => select(undefined)} saved={message => {
      select(undefined); setMessage(message); refresh();
    }}/>}
  </>;
}
