import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, MonitorUp, Square, Tv } from 'lucide-react';
import type { useScreenShare } from '../../services/useScreenShare';

export function SharePanel({ share }: { share: ReturnType<typeof useScreenShare> }) {
  const desktop = (window as any).electronAPI;
  const [choices, setChoices] = useState<{ id: string; name: string }[]>([]);
  const [selected, setSelected] = useState('');
  const [copied, setCopied] = useState('');
  const [warning, setWarning] = useState('');
  const preview = useRef<HTMLVideoElement>(null);
  const { activeSession: session, localStream, status, paired } = share;
  const active = !!localStream || status === 'connecting';

  useEffect(() => {
    if (preview.current) preview.current.srcObject = localStream;
    if (localStream || !desktop) return;
    setSelected('');
    setWarning('');
    desktop.getScreenSources().then((items: typeof choices) => {
      setChoices(items);
      if (!items.length) setWarning('No displays found. Check screen recording permissions and reopen this panel.');
    }).catch(() => setWarning('Could not list displays. Reopen this panel.'));
  }, [localStream, desktop]);

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      setTimeout(() => setCopied(''), 1800);
    } catch { setWarning('Clipboard unavailable. Select the value and copy it manually.'); }
  }

  return <div className="cc-scroll cc-settings">
    {(share.errorMsg || warning) && <p role="alert">{share.errorMsg || warning}</p>}
    {active ? <>
      <div className="cc-row">
        <strong>{status === 'connecting' ? 'Connecting…' : paired ? 'Viewer connected' : 'Waiting for a viewer'}</strong>
        <button className="cc-stop" onClick={share.stopScreenShare}><Square/> Stop sharing</button>
      </div>
      <div className="cc-two">
        <video ref={preview} autoPlay muted playsInline className="cc-video"/>
        {session && <div className="cc-credentials">
          <span>Give these details to one signed-in viewer in Watch Stream.</span>
          {Object.entries({ 'Session ID': session.sessionId, 'Password': session.password || '' }).map(([name, value]) =>
            <div className="cc-row" key={name}>{name}<code>{value}</code>
              <button aria-label={'Copy ' + name} onClick={() => copy(name, value)}>{copied === name ? <Check/> : <Copy/>}</button>
            </div>)}
          <span>Expires at {new Date(session.expiresAt).toLocaleTimeString()}</span>
        </div>}
      </div>
      {paired && desktop?.platform === 'win32' && <label className="cc-check">
        <input type="checkbox" checked={share.controlAllowed} onChange={e => share.allowControl(e.target.checked)}/>
        Allow this viewer to control my mouse and keyboard across the desktop
      </label>}
    </> : <>
      <div className="cc-row">
        <strong>Share a window or display</strong>
        <Link to="/screen-share/view" className="inline-flex items-center gap-2 hover:underline"><Tv size={16}/>Watch Stream</Link>
      </div>
      <p className="cc-hint">The viewer gets video only. Your microphone and system audio stay separate. A session lasts up to 60 minutes.</p>
      {desktop && <label>Source
        <select value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">Choose a window or display</option>
          {choices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      <button className="cc-primary" disabled={!!desktop && !selected} onClick={() => share.startScreenShare(selected)}>
        <MonitorUp/> Start screen sharing
      </button>
    </>}
  </div>;
}
