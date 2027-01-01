import { useEffect, useRef, useState } from 'react';
import { Archive, ArchiveRestore, CirclePause, Copy, History, MailCheck, MonitorOff, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import { Activity, ActivityList, api, date, failure, initials, State, useAdmin, useResource } from '../components/layout/AdminLayout';

export type Account = {
  id: string; email: string; plan: 'free' | 'basic' | 'premium'; role: 'user' | 'admin';
  billingPlan: string; verified: boolean; manual: boolean; owner: boolean; archived: boolean;
  suspended: boolean; createdAt: string; updatedAt: string;
};
export type Selection = { user: Account; history: boolean };
type Change = {
  operation: 'status' | 'plan' | 'role' | 'sessions' | 'verification' | 'archive';
  body: Record<string, string | boolean>; label: string; note: string; typeEmail?: boolean; danger?: boolean;
};

export function AccountStatus({ user }: { user: Account }) {
  const status = user.archived ? 'Archived' : user.suspended ? 'Suspended' : 'Active';
  return <span className={'ad-status ' + status.toLowerCase()}>{status}</span>;
}

function AccountHistory({ id }: { id: string }) {
  const { data, error, reload } = useResource<Activity[]>('logs?targetId=' + id);
  return <div className="ad-account-log"><h3>Latest admin changes</h3>
    {data ? <ActivityList entries={data}/> : <State error={error} reload={reload}/>}</div>;
}

interface Props extends Selection { close: () => void; saved: (message: string) => void }

export default function AccountPanel({ user, history, close, saved }: Props) {
  const { session } = useAdmin();
  const dialog = useRef<HTMLDialogElement>(null);
  const initial = user.manual ? user.plan : 'billing';
  const [plan, setPlan] = useState(initial);
  const [showHistory, setHistory] = useState(history);
  const [change, setChange] = useState<Change>();
  const [confirmEmail, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');
  const admin = user.role === 'admin';
  const protectedAccount = user.owner || session.id === user.id || (admin && !session.owner);
  const canManage = !protectedAccount && !admin && !user.archived;
  const canConfirm = !change?.typeEmail || confirmEmail.trim().toLowerCase() === user.email;

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useEffect(() => {
    dialog.current?.scrollTo(0, 0);
    dialog.current?.querySelector<HTMLElement>('[data-focus]')?.focus({ preventScroll: true });
  }, [change, showHistory]);

  function back() {
    setChange(undefined); setEmail(''); setError('');
  }

  async function commit() {
    if (!change || busy || !canConfirm) return;
    setBusy(true); setError('');
    try {
      const { data } = await api.put('/admin/users/' + user.id + '/' + change.operation, {
        ...change.body, updatedAt: user.updatedAt, confirmEmail: change.typeEmail ? confirmEmail : undefined,
      }, { timeout: 30000 });
      saved(data.message + ' · ' + user.email + (data.logged ? '' : ' · Activity log unavailable'));
    } catch (e) { setError(failure(e)); setBusy(false); }
  }

  async function copyId() {
    try { await navigator.clipboard.writeText(user.id); setCopyMessage('Copied'); }
    catch { setCopyMessage('Select the ID to copy'); }
  }

  return <dialog className="ad-dialog ad-drawer" ref={dialog} aria-label="Manage user"
    onCancel={e => { e.preventDefault(); if (!busy) change ? back() : close(); }}>
    <header className="ad-between"><h2 tabIndex={-1} data-focus>{change ? 'Confirm change' : 'Account details'}</h2>
      <button aria-label="Close" disabled={busy} onClick={close}><X/></button></header>
    <div className="ad-person">
      <div className="ad-identity"><span className="ad-avatar">{initials(user.email)}</span>
        <div><b>{user.email}</b><small>{user.owner ? 'Owner' : admin ? 'Admin' : 'User'} · Joined {date(user.createdAt)}</small></div>
      </div>
      <div className="ad-id"><code>{user.id}</code><button onClick={copyId} aria-label="Copy account ID" title="Copy account ID"><Copy/></button>
        <small role="status">{copyMessage}</small></div>
      <div className="ad-pills"><AccountStatus user={user}/><span className="ad-badge violet">{user.plan}{user.manual && ' · Manual'}</span>
        <span className="ad-verification">{user.verified ? 'Verified' : 'Unverified'}</span></div>
    </div>
    {change ? <div className="ad-confirm">
      <h2>{change.label}?</h2><p>{change.note}</p>
      {change.typeEmail && <label>Type the account email to confirm
        <input type="email" autoComplete="off" value={confirmEmail} disabled={busy} onChange={e => setEmail(e.target.value)}/></label>}
      {error && <p role="alert">{error}</p>}
      <div className="ad-actions"><button disabled={busy} onClick={back}>Back</button>
        <button className={change.danger ? 'ad-destructive' : 'ad-primary'} disabled={busy || !canConfirm} onClick={commit}>{busy ? 'Saving…' : 'Confirm'}</button></div>
    </div> : <>
      <div className="ad-tabs">
        <button aria-pressed={!showHistory} onClick={() => setHistory(false)}><SlidersHorizontal/>Actions</button>
        <button aria-pressed={showHistory} onClick={() => setHistory(true)}><History/>Activity</button>
      </div>
      {showHistory ? <AccountHistory id={user.id}/> : <div className="ad-controls">
        {protectedAccount && <p>This account is protected. You can review its activity.</p>}
        {!protectedAccount && user.archived && <div className="ad-setting">
          <ArchiveRestore/><div><b>Archived account</b><p>Restored accounts stay suspended.</p></div>
          {session.owner ? <button onClick={() => setChange({ operation:'archive', body:{ archived:false }, label:'Restore this account',
            note:'The account will appear under Suspended. Reactivate it separately to allow sign-in.' })}>Restore</button> : <small>Owner only</small>}
        </div>}
        {canManage && session.owner && <section className="ad-tier">
          <h3>Subscription</h3>
          <div className="ad-setting"><label>Plan access<select aria-label="Plan access" value={plan} onChange={e => setPlan(e.target.value)}>
            <option value="billing">Use subscription ({user.billingPlan})</option>
            <option value="free">Free</option><option value="basic">Basic</option><option value="premium">Premium</option>
          </select></label>
          <button disabled={plan === initial} onClick={() => setChange({ operation:'plan', body:{ plan },
            label:plan === 'billing' ? 'Restore subscription access' : 'Set plan to ' + plan,
            note:'Billing stays unchanged. A manual plan blocks new purchases until you select Use subscription.' })}>Change plan</button></div>
        </section>}
        {!protectedAccount && !user.archived && <>
          <h3>Account access</h3>
          {session.owner && <div className="ad-setting"><ShieldCheck/><div><b>Admin access</b>
            <p>{user.suspended ? 'Reactivate this account first.' : 'A role change ends existing sessions.'}</p></div>
            <button disabled={user.suspended} onClick={() => setChange({ operation:'role', body:{ role:admin ? 'user' : 'admin' },
              label:admin ? 'Remove admin access' : 'Grant admin access',
              note:admin ? 'This person will lose access to the admin console.' : 'This person will be able to view users, activity and prompts, and suspend or reactivate ordinary users.' })}>
              {admin ? 'Remove admin' : 'Make admin'}</button></div>}
          {admin && <p>Remove admin access before managing this account.</p>}
          {canManage && session.owner && <>
            <div className="ad-setting"><MailCheck/><div><b>Email verification</b><p>{user.verified ? 'Marked as verified.' : 'Requires an independent check.'}</p></div>
              <button onClick={() => setChange({ operation:'verification', body:{ verified:!user.verified }, typeEmail:!user.verified,
                label:user.verified ? 'Remove verification' : 'Manually verify email',
                note:user.verified ? 'The email will be marked unverified. This does not suspend the account.' :
                'Only continue if you have independently verified that this person controls this address. This action is logged and does not send an email.' })}>
                {user.verified ? 'Unverify' : 'Verify email'}</button>
            </div>
            <div className="ad-setting"><MonitorOff/><div><b>Sessions</b><p>Require a fresh sign-in.</p></div>
              <button onClick={() => setChange({ operation:'sessions', body:{ revokeSessions:true }, label:'Sign out on all devices',
                note:'Existing sessions will be rejected on the next request. Hosted screen shares will close. The user can sign in again.' })}>Sign out all</button>
            </div>
          </>}
          {canManage && <>
            <div className="ad-setting"><CirclePause/><div><b>Sign-in access</b><p>{user.suspended ? 'Blocked until reactivated.' : 'Account data is preserved.'}</p></div>
              <button className={user.suspended ? 'ad-primary' : 'ad-danger'} onClick={() => setChange({
                operation:'status', body:{ suspended:!user.suspended }, label:user.suspended ? 'Reactivate user' : 'Suspend user', danger:!user.suspended,
                note:user.suspended ? 'They can sign in again with their existing credentials.' : 'Sign-in and new requests will be blocked. Hosted screen shares will close. Billing continues separately.' })}>
                {user.suspended ? 'Reactivate' : 'Suspend'}</button>
            </div>
            {session.owner && <div className="ad-setting"><Archive/><div><b>Archive account</b><p>Remove from the current list.</p></div>
              <button className="ad-danger" onClick={() => setChange({ operation:'archive', body:{ archived:true }, typeEmail:true, danger:true,
                label:'Archive this account', note:'Sign-in will stop and hosted shares will close. The account can be restored. Its records and any existing billing will be kept.' })}>Archive</button>
            </div>}
          </>}
        </>}
      </div>}
    </>}
  </dialog>;
}
