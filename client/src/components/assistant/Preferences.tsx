import { useEffect, useState } from 'react';
import { AudioLines, SlidersHorizontal, UserRound, Languages, Keyboard, Scan, RotateCcw } from 'lucide-react';
import api from '../../services/api';
import { SoundOptions, sources } from '../../services/voice';
import { AnswerLength, answerLengths, lengthGuidance, readAnswerLength } from '../../services/answerLength';
import type { useVoice } from '../../services/useVoice';

export interface Preferences extends SoundOptions {
  persona: string;
  instructions: string;
  useResume: boolean;
  theme: string;
  opacity: number;
  font: number;
  answerLength: AnswerLength;
  tone: string;
  autoAnswer: boolean;
  vision: string;
}

export const defaults: Preferences = {
  source: 'mic', device: '', gain: 100, pauseMs: 1000, language: 'auto',
  accurateSpeech: false, speechTerms: 'OOPs, OOP, Java, Python, SQL, DBMS, Node.js, API',
  persona: 'Job interview', instructions: '', useResume: true,
  theme: 'graphite', opacity: 96, font: 15,
  answerLength: 'short', tone: 'Professional', autoAnswer: true, vision: 'Explain the question',
};

export const languages: Record<string, string> = { auto: 'Auto-detect', en: 'English', hi: 'Hindi' };
const tabs = { Sound: AudioLines, Persona: UserRound, Style: SlidersHorizontal, Speech: Languages, Vision: Scan, Keys: Keyboard };
export type Tab = keyof typeof tabs;

export function readSettings(): Preferences {
  try {
    const stored = JSON.parse(localStorage.getItem('cc:preferences:v1') || '{}');
    if (stored.source && !Object.prototype.hasOwnProperty.call(sources, stored.source)) return defaults;
    if (stored.opacity !== undefined && (!Number.isFinite(stored.opacity) || stored.opacity < 30 || stored.opacity > 100)) stored.opacity = defaults.opacity;
    const { detail, ...preferences } = stored;
    return { ...defaults, ...preferences, answerLength: readAnswerLength(preferences.answerLength ?? detail), instructions: '' };
  } catch { return defaults; }
}

interface Props {
  tab: Tab;
  selectTab: (tab: Tab) => void;
  settings: Preferences;
  patch: (values: Partial<Preferences>) => void;
  voice: ReturnType<typeof useVoice>;
  resume: string;
  setResume: (name: string) => void;
  groqSpeech: boolean;
}

function ResumeUpload({ onUploaded }: { onUploaded: (name: string) => void }) {
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    if (file.size > 5 * 1024 * 1024) { setError('Choose a file up to 5 MB.'); return; }
    const form = event.currentTarget;
    const body = new FormData();
    body.append('resume', file);
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post('/resume/upload', body, { timeout: 75000 });
      if (typeof data?.resume?.originalName !== 'string') throw new Error();
      onUploaded(data.resume.originalName);
      setFile(undefined);
      form.reset();
    } catch (err: any) {
      const message = err.response?.data?.message;
      setError(typeof message === 'string' ? message : 'Could not upload this résumé. Try again.');
    } finally { setBusy(false); }
  }
  return <form onSubmit={upload}>
    <p className="cc-hint">Upload a PDF or TXT file up to 5 MB for analysis and storage in your account.</p>
    <div className="cc-row">
      <input aria-label="Choose résumé" type="file" accept=".pdf,.txt" disabled={busy}
        onChange={e => { setFile(e.target.files?.[0]); setError(''); }}/>
      <button className="cc-primary" disabled={!file || busy}>{busy ? 'Uploading…' : 'Upload résumé'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

export function PreferencesPanel({ tab, selectTab, settings: s, patch, voice, resume, setResume, groqSpeech }: Props) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    if (tab !== 'Sound' || !navigator.mediaDevices?.enumerateDevices) return;
    const refresh = () => navigator.mediaDevices.enumerateDevices().then(list =>
      setDevices(list.filter(device => device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default'))
    ).catch(() => setDevices([]));
    refresh();
    navigator.mediaDevices.addEventListener('devicechange', refresh);
    return () => navigator.mediaDevices.removeEventListener('devicechange', refresh);
  }, [tab, voice.state]);

  function choice(key: keyof Preferences, title: string, values: string[] | Record<string, string>) {
    const entries = Array.isArray(values) ? values.map(v => [v, v]) : Object.entries(values);
    return <label>{title}
      <select value={String(s[key])} onChange={event => patch({ [key]: event.target.value })}>
        {entries.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>;
  }

  function slider(key: 'gain' | 'pauseMs' | 'opacity' | 'font', title: string, min: number, max: number, step: number, suffix: string) {
    return <label><span className="cc-row">{title}<output>{s[key]}{suffix}</output></span>
      <input type="range" min={min} max={max} step={step} value={s[key]} onChange={e => patch({ [key]: Number(e.target.value) })}/>
    </label>;
  }

  return <>
    <div className="cc-tabs" aria-label="Settings sections">
      {(Object.keys(tabs) as Tab[]).map(key => {
        const Icon = tabs[key];
        return <button key={key} aria-pressed={tab === key} onClick={() => selectTab(key)}><Icon/>{key}</button>;
      })}
    </div>
    <div className="cc-scroll cc-settings" key={tab}>
      {tab === 'Sound' && <>
        <div className="cc-two">
          {choice('source', 'Listen to', sources)}
          {s.source !== 'system' ? choice('device', 'Input device', {
            '': 'Default microphone',
            ...(s.device && !devices.some(d => d.deviceId === s.device) ? { [s.device]: 'Saved microphone (unavailable)' } : {}),
            ...Object.fromEntries(devices.map((d, i) => [d.deviceId, d.label || 'Microphone ' + (i + 1)])),
          }) : <p className="cc-hint">Windows captures audio playing through your selected output device.</p>}
        </div>
        <div className="cc-row cc-test">
          <button className="cc-soft" onClick={() => voice.state === 'paused' ? voice.start(true) : voice.pause()}>
            <AudioLines/>{voice.state === 'paused' ? 'Test input' : voice.state === 'testing' ? 'Stop test' : 'Pause'}
          </button>
          <meter aria-label="Input level" min={0} max={100} value={voice.level}/>
          <span>{voice.level}%</span>
        </div>
        <p className="cc-hint">Test locally without uploading audio. Speak or play sound and check the level. Switching sources while live restarts capture.</p>
        <div className="cc-two">
          {slider('gain', 'Input gain', 25, 200, 5, '%')}
          {slider('pauseMs', 'Speech pause', 500, 2500, 100, ' ms')}
        </div>
      </>}
      {tab === 'Persona' && <>
        {choice('persona', 'Practice mode', ['Job interview', 'Coding practice', 'Behavioural interview', 'System design'])}
        <label>Guidelines for this session<textarea rows={3} value={s.instructions} maxLength={1000}
          placeholder="Focus on my projects and use examples from my experience."
          onChange={event => patch({ instructions: event.target.value })}/></label>
        <label className="cc-check"><input type="checkbox" checked={s.useResume} onChange={e => patch({ useResume: e.target.checked })}/>
          Use my latest résumé · {resume || 'No résumé uploaded'}</label>
        <ResumeUpload onUploaded={setResume}/>
      </>}
      {tab === 'Style' && <>
        <div className="cc-two">
          <div>
            <strong>Answer length</strong>
            <p className="cc-hint">{lengthGuidance[s.answerLength]}</p>
          </div>
          <div className="cc-length" role="group" aria-label="Answer length">
            {(Object.keys(answerLengths) as AnswerLength[]).map(length =>
              <button key={length} aria-pressed={s.answerLength === length} onClick={() => patch({ answerLength: length })}>
                {answerLengths[length]}
              </button>)}
          </div>
        </div>
        <div className="cc-two">
          {slider('font', 'Font size', 12, 23, 1, ' px')}
          {slider('opacity', 'Overlay opacity', 30, 100, 1, '%')}
        </div>
        {choice('theme', 'Theme', { graphite: 'Graphite', black: 'Pure black', midnight: 'Midnight blue' })}
      </>}
      {tab === 'Speech' && <>
        <div className="cc-two">
          {choice('language', 'Recognition and answer language', languages)}
          <p className="cc-hint">Choose English for short English questions. Use Auto-detect when switching languages.</p>
        </div>
        <label>Technical terms for this session
          <input type="text" maxLength={160} placeholder="Names and acronyms, separated by commas"
            value={s.speechTerms} onChange={e => patch({ speechTerms: e.target.value })}/>
        </label>
        {groqSpeech && <label className="cc-check"><input type="checkbox" checked={s.accurateSpeech}
          onChange={e => patch({ accurateSpeech: e.target.checked })}/>
          Higher accuracy on Groq · full Whisper V3 (may cost more)</label>}
        <label className="cc-check"><input type="checkbox" checked={s.autoAnswer} onChange={e => patch({ autoAnswer: e.target.checked })}/>
          Answer spoken questions automatically</label>
        {!s.autoAnswer && <p className="cc-hint">Review the transcript in the question box, edit it and press Send. Additional questions stay in Transcript.</p>}
        <div className="cc-two">
          {choice('tone', 'Tone', ['Professional', 'Conversational', 'Technical'])}
          {choice('answerLength', 'Answer length', answerLengths)}
        </div>
      </>}
      {tab === 'Vision' && <>
        {choice('vision', 'Default screenshot instruction', ['Explain the question', 'Give me a hint', 'Review my code', 'Solve step by step'])}
        <p className="cc-hint">Analyze opens a screenshot preview. Send uploads that single image to the AI service. Screen sharing is a separate video session with a viewer.</p>
      </>}
      {tab === 'Keys' && <div className="cc-keys">
        {Object.entries({ 'Send question': 'Enter', 'Close panel or discard preview': 'Esc', 'Capture screen': 'Ctrl + Enter',
          'Previous / next answer': 'Ctrl + [ / ]', 'Move desktop overlay': 'Ctrl + arrows', 'Hide / show desktop overlay': 'Ctrl + /' })
          .map(([label, keys]) => <div className="cc-row" key={label}>{label}<kbd>{keys}</kbd></div>)}
      </div>}
      <button className="cc-muted" onClick={() => patch(defaults)}><RotateCcw/>Reset preferences</button>
    </div>
  </>;
}
