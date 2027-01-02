import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, AudioLines, Download, Monitor, Settings, UserRound } from 'lucide-react';
import api, { getDesktopDownloadUrl } from '../services/api';

export default function Dashboard({ paymentReturn = false }: { paymentReturn?: boolean }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [plan, setPlan] = useState('Loading…');
  const [notice, setNotice] = useState('');
  const orderId = paymentReturn && params.get('success') === 'true' && params.get('plan')
    ? params.get('order_id') : null;

  useEffect(() => {
    if (paymentReturn && !orderId) {
      navigate('/dashboard', { replace: true });
      return;
    }
    const ctrl = new AbortController();
    const options = { signal: ctrl.signal, timeout: 30000 };
    async function loadPlan() {
      if (orderId) {
        try {
          const { data } = await api.post('/payment/cashfree/verify-order', { orderId }, options);
          if (!ctrl.signal.aborted) setNotice(data.verified ? 'Payment verified.' : 'Payment is still pending.');
        } catch {
          if (!ctrl.signal.aborted) setNotice('Could not verify this payment. Check your order before trying again.');
        }
      }
      if (ctrl.signal.aborted) return;
      try {
        const { data } = await api.get('/payment/status', options);
        if (!ctrl.signal.aborted) setPlan(typeof data.plan === 'string' ? data.plan : 'Unavailable');
      } catch {
        if (!ctrl.signal.aborted) setPlan('Unavailable');
      }
    }
    void loadPlan();
    return () => ctrl.abort();
  }, [navigate, orderId, paymentReturn]);

  return <div className="space-y-7 text-slate-900 dark:text-white">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
      <span className="text-sm text-slate-500 dark:text-slate-400">Current plan
        <strong className="capitalize ml-2 text-indigo-700 dark:text-indigo-300">{plan}</strong>
      </span>
    </header>
    {notice && <p role="status">{notice}</p>}

    <section className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-950 via-indigo-900 to-violet-700 p-7 lg:p-12 text-white">
      <div className="hidden lg:grid absolute right-0 inset-y-0 w-1/3 place-items-center pointer-events-none" aria-hidden="true">
        {[160, 240, 320, 400, 480].map(size => <div key={size} style={{ width: size, height: size }}
          className="absolute rounded-full border border-white/10" />)}
        <div className="rounded-3xl p-5 bg-white/10 border border-white/30 shadow-xl -rotate-6">
          <AudioLines className="w-16 h-16" strokeWidth={1.5}/>
        </div>
      </div>
      <div className="relative lg:w-2/3">
        <p className="flex items-center gap-2 text-indigo-200 font-semibold text-sm"><Monitor size={17}/>Windows 10 / 11 · 64-bit</p>
        <h2 className="mt-4 text-3xl md:text-4xl font-bold tracking-tight">CareerCopilot for Windows</h2>
        <p className="mt-3 max-w-lg text-indigo-100 leading-relaxed">
          Use the desktop app to ask questions, transcribe audio, analyze your screen or join a screen sharing session.
        </p>
        <a href={getDesktopDownloadUrl()} download="CareerCopilotSetup.exe"
          className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 mt-7 text-indigo-950 font-semibold shadow-md hover:bg-indigo-50">
          <Download size={18}/>Download for Windows
        </a>
        <p className="mt-3 text-sm text-indigo-200">CareerCopilotSetup.exe</p>
      </div>
    </section>

    <div className="grid gap-5 lg:grid-cols-2">
      <section className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-dark-900">
        <h2 className="flex items-center gap-2 font-semibold text-lg"><Monitor size={19}/>Set up the desktop app</h2>
        <ol className="mt-4 list-decimal pl-5 space-y-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          <li>Run the installer on your Windows PC.</li>
          <li>Open CareerCopilot and sign in with this account.</li>
          <li>Type a question or select Share to start or join a session.</li>
        </ol>
      </section>
      <section className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-dark-900">
        <h2 className="flex items-center gap-2 font-semibold text-lg"><UserRound size={19}/>Your profile</h2>
        <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          Manage your contact details, target role, experience and skills here on the website.
        </p>
        <Link to="/settings" className="inline-flex items-center gap-2 mt-5 text-sm text-indigo-700 dark:text-indigo-300 font-semibold hover:underline">
          <Settings size={16}/>Open settings<ArrowUpRight size={15}/>
        </Link>
      </section>
    </div>
  </div>;
}
