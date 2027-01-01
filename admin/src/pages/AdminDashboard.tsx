import { Link } from 'react-router-dom';
import { ArrowUpRight, Users, UserRoundX, MessagesSquare, Layers } from 'lucide-react';
import { Activity, ActivityList, PageTitle, State, useAdmin, useResource } from '../components/layout/AdminLayout';

interface Stats {
  plans: { _id: string; count: number; suspended: number }[];
  months: { date: string; count: number }[];
  interviews: number;
  payments: { _id: string; amount: number }[];
}

export default function AdminDashboard() {
  const { base } = useAdmin();
  const { data, error, reload } = useResource<Stats>('analytics');
  const logs = useResource<Activity[]>('logs');
  const plans = ['free', 'basic', 'premium'].map(name =>
    ({ name, count: data?.plans.find(p => p._id === name)?.count || 0 }));
  const total = plans.reduce((n, p) => n + p.count, 0);
  const suspended = data?.plans.reduce((n, p) => n + p.suspended, 0) || 0;
  const metrics = [
    { label: 'Total users', value: total, icon: Users, color: 'violet' },
    { label: 'Basic or Premium', value: total - plans[0].count, icon: Layers, color: 'blue' },
    { label: 'Interviews this month', value: data?.interviews || 0, icon: MessagesSquare, color: 'green' },
    { label: 'Suspended', value: suspended, icon: UserRoundX, color: 'orange' },
  ];
  const max = Math.max(1, ...data?.months.map(m => m.count) || []);
  return <>
    <PageTitle title="Overview" subtitle="Account access and interview activity." reload={() => { reload(); logs.reload(); }}/>
    {!data ? <State error={error} reload={reload}/> : <>
      <div className="ad-metrics">{metrics.map(({ label, value, icon: Icon, color }) =>
        <div key={label} className="ad-card"><span className={'ad-icon ' + color}><Icon/></span>
          <p>{label}</p><strong>{value.toLocaleString()}</strong></div>)}</div>
      <div className="ad-charts">
        <section className="ad-card"><h2>New accounts</h2><p>Monthly registrations · last six months</p>
          <div className="ad-bars">{data.months.map(item =>
            <div key={item.date}><b>{item.count}</b><i style={{ height: (item.count / max * 72) + '%' }}/>
            <span>{new Date(item.date + '-01T00:00:00Z').toLocaleDateString('en', { month: 'short', timeZone: 'UTC' })}</span></div>)}</div>
        </section>
        <section className="ad-card"><div className="ad-between"><h2>Plan access</h2><Link to={base + '/users'}>Manage users <ArrowUpRight/></Link></div>
          <p>Includes manual plan assignments</p>
          <div className="ad-stack">{plans.map(({ name, count }) => <i className={name} key={name} style={{ width: (100 * count / (total || 1)) + '%' }}/>)}</div>
          {plans.map(({ name, count }) => <div key={name} className="ad-plan"><i className={name}/>{name}<b>{count}</b><span>{Math.round(100 * count / (total || 1))}%</span></div>)}
        </section>
      </div>
      {!!data.payments.length && <section className="ad-card ad-pay"><div><h2>Successful payment records</h2>
        <p>All time, by currency. Records may include sandbox transactions.</p></div>
        {data.payments.map(p => <strong key={p._id}>{p._id} {p.amount.toLocaleString()}</strong>)}</section>}
    </>}
    <section className="ad-card"><div className="ad-between"><h2>Recent activity</h2><Link to={base + '/activity'}>View all <ArrowUpRight/></Link></div>
      {logs.data ? <ActivityList entries={logs.data.slice(0, 4)}/> : <State error={logs.error} reload={logs.reload}/>}</section>
  </>;
}
