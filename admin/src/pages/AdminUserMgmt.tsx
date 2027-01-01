import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, ShieldCheck, X } from 'lucide-react';
import { api, date, failure, initials, PageTitle, State, useAdmin, useResource } from '../components/layout/AdminLayout';

type Account = {
  id: string; email: string; plan: 'free' | 'basic' | 'premium'; role: 'user' | 'admin';
  verified: boolean; manual: boolean; owner: boolean; suspended: boolean; createdAt: string; updatedAt: string;
};
type Directory = { users: Account[]; total: number; limit: number; page: number };
type Change = { operation: 'status' | 'plan' | 'role'; value: string | boolean; label: string; note: string };

function Manage({ user, close, saved }: { user: Account; close: () => void; saved: (message: string) => void }) {
  const { session } = useAdmin();
  const dialog = useRef<HTMLDialogElement>(null);
  const initial = user.manual ? user.plan : 'billing';
  const [plan, setPlan] = useState(initial);
  const [change, setChange] = useState<Change>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const admin = user.role === 'admin';
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  async function commit() {
    if (!change || busy) return;
    setBusy(true); setError('');
    try {
      const key = change.operation === 'status' ? 'suspended' : change.operation;
      const { data } = await api.put('/admin/users/' + user.id + '/' + change.operation, {
        [key]: change.value, updatedAt: user.updatedAt,
      });
      saved(data.message + ' · ' + user.email + (data.logged ? '' : ' · Activity log unavailable'));
    } catch (e) { setError(failure(e)); setBusy(false); }
  }
  return <dialog className="ad-dialog" ref={dialog} aria-label="Manage user"
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <div className="ad-between"><h2>{change ? 'Confirm change' : 'Manage user'}</h2>
      <button aria-label="Close" disabled={busy} onClick={close}><X/></button></div>
    <div className="ad-identity"><div className="ad-avatar">{initials(user.email)}</div>
      <div><b>{user.email}</b><small>{admin ? 'Admin' : 'User'} · {user.plan} · {user.suspended ? 'Suspended' : 'Active'}</small></div></div>
    {change ? <>
      <h2>{change.label}?</h2><p>{change.note}</p>
      {error && <p role="alert">{error}</p>}
      <div className="ad-actions"><button disabled={busy} onClick={() => { setError(''); setChange(undefined); }}>Back</button>
        <button className="ad-primary" disabled={busy} onClick={commit}>{busy ? 'Saving…' : 'Confirm'}</button></div>
    </> : <>
      {!admin && session.owner && <div className="ad-setting">
        <label>Plan access<select aria-label="Plan access" value={plan} onChange={e => setPlan(e.target.value)}>
          <option value="billing">Use subscription</option><option value="free">Free</option>
          <option value="basic">Basic</option><option value="premium">Premium</option>
        </select></label>
        <button disabled={plan === initial} onClick={() => setChange({ operation: 'plan', value: plan,
          label: plan === 'billing' ? 'Restore subscription access' : 'Set plan to ' + plan,
          note: 'This changes access only. It does not charge, refund or cancel a subscription. A manual plan stays in effect until you restore subscription access.' })}>Change plan</button>
      </div>}
      {session.owner && <div className="ad-setting"><div><b>Admin access</b>
        <p>{user.suspended ? 'Reactivate this account first.' : 'Changing the role signs the user out.'}</p></div>
        <button disabled={user.suspended} onClick={() => setChange({ operation: 'role', value: admin ? 'user' : 'admin',
          label: admin ? 'Remove admin access' : 'Grant admin access',
          note: admin ? 'This person will lose access to the admin console.' : 'This person can view accounts, activity and prompts, and suspend or reactivate regular users.' })}>
          {admin ? 'Remove admin' : 'Make admin'}</button></div>}
      {!admin && <div className="ad-setting"><div><b>Account status</b><p>Account data will be kept.</p></div>
        <button className={user.suspended ? '' : 'ad-danger'} onClick={() => setChange({
          operation: 'status', value: !user.suspended, label: user.suspended ? 'Reactivate user' : 'Suspend user',
          note: user.suspended ? 'They can sign in again with their existing credentials.' : 'This blocks sign-in and new requests and ends hosted screen shares. Billing continues separately.' })}>
          {user.suspended ? 'Reactivate' : 'Suspend'}</button></div>}
      {admin && <p>Remove the admin role before changing the plan or account status.</p>}
    </>}
  </dialog>;
}

export default function AdminUserMgmt() {
  const { session } = useAdmin();
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({ q: '', plan: '', role: '', status: '', page: '1' });
  const [selected, select] = useState<Account>();
  const [message, setMessage] = useState('');
  const { data, error, reload } = useResource<Directory>('users?' + new URLSearchParams(filters));
  useEffect(() => {
    const timer = setTimeout(() => setFilters(old => old.q === query.trim() ? old : { ...old, q: query.trim(), page: '1' }), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const pages = Math.max(1, Math.ceil((data?.total || 0) / (data?.limit || 20)));
  function page(n: number) { setFilters(old => ({ ...old, page: String(n) })); }
  useEffect(() => { if (data && data.page > pages) page(pages); }, [data, pages]);
  function filter(field: 'plan' | 'status' | 'role', options: string[]) {
    return <select aria-label={'Filter by ' + field} value={filters[field]}
      onChange={e => setFilters({ ...filters, [field]: e.target.value, page: '1' })}>
      <option value="">All {field === 'status' ? 'statuses' : field + 's'}</option>
      {options.map(option => <option key={option} value={option.toLowerCase()}>{option}</option>)}
    </select>;
  }
  return <>
    <PageTitle title="Users" subtitle={session.owner ? 'Manage account access, plans and admin roles.' : 'Suspend or reactivate users. Only the owner can assign plans or roles.'} reload={reload}/>
    {message && <div className="ad-notice" role="status">{message}<button aria-label="Dismiss" onClick={() => setMessage('')}><X/></button></div>}
    <section className="ad-card ad-directory">
      <div className="ad-filters">
        <label><Search/><input type="search" aria-label="Search by email" placeholder="Search by email" maxLength={100}
          value={query} onChange={e => setQuery(e.target.value)}/></label>
        {filter('plan', ['Free','Basic','Premium'])}{filter('role', ['User','Admin'])}{filter('status', ['Active','Suspended'])}
      </div>
      {!data ? <State error={error} reload={reload}/> : !data.users.length ?
        <div className="ad-empty">No matching accounts.<button onClick={() => { setQuery(''); setFilters({ q:'', role:'', plan:'', status:'', page:'1' }); }}>Clear filters</button></div> :
        <><div className="ad-table"><table>
          <thead><tr>{['Account', 'Role', 'Plan', 'Status', 'Joined', 'Actions'].map(name => <th key={name}>{name}</th>)}</tr></thead>
          <tbody>{data.users.map(user => {
            const self = session.id === user.id;
            const protectedUser = self || user.owner || (!session.owner && user.role === 'admin');
            return <tr key={user.id}>
              <td><div className="ad-identity"><div className="ad-avatar">{initials(user.email)}</div>
                <div><b title={user.email}>{user.email}</b><small>{user.verified ? 'Verified' : 'Unverified'}{self ? ' · You' : ''}</small></div></div></td>
              <td data-label="Role">{user.owner ? 'Owner' : user.role === 'admin' ? 'Admin' : 'User'}</td>
              <td data-label="Plan"><span className={'ad-badge ' + (user.plan === 'premium' ? 'violet' : user.plan === 'basic' ? 'blue' : '')}>{user.plan}</span>{user.manual && <small>Manual</small>}</td>
              <td data-label="Status"><span className={'ad-status ' + (user.suspended ? 'off' : '')}>{user.suspended ? 'Suspended' : 'Active'}</span></td>
              <td data-label="Joined">{date(user.createdAt)}</td>
              <td>{protectedUser ? <span className="ad-protected"><ShieldCheck/>Protected</span> :
                <button aria-label={'Manage ' + user.email} onClick={() => { select(user); setMessage(''); }}>Manage</button>}</td>
            </tr>;
          })}</tbody>
        </table></div>
        <div className="ad-pager"><span>{data.total} account{data.total === 1 ? '' : 's'}</span>
          <button aria-label="Previous page" disabled={data.page <= 1} onClick={() => page(data.page - 1)}><ChevronLeft/></button>
          {data.page} / {pages}
          <button aria-label="Next page" disabled={data.page >= pages} onClick={() => page(data.page + 1)}><ChevronRight/></button></div></>}
    </section>
    {selected && <Manage user={selected} close={() => select(undefined)} saved={message => {
      select(undefined); setMessage(message); reload();
    }}/>}
  </>;
}
