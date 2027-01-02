import { memo, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Sparkles, ChevronLeft, ChevronRight, ArrowUp, Pause, Play, MonitorUp, Settings2, History,
  AudioLines, Scan, Copy, Check, Captions, LoaderCircle, Mic, X, Minus, Pencil, ChevronDown,
  Trash2, Volume2, GripVertical, FileText, Square,
} from 'lucide-react';
import { PreferencesPanel, Preferences, readSettings, languages, Tab } from '../components/assistant/Preferences';
import { SharePanel } from '../components/assistant/SharePanel';
import { useScreenShare } from '../services/useScreenShare';
import { useVoice } from '../services/useVoice';
import { sources, Source } from '../services/voice';
import api from '../services/api';
import { AssistantOptions, modelChoices, requestFailure, screenPayload } from '../services/assistant';
import { AnswerLength, answerLengths, answerPreview, lengthGuidance, readAnswerLength } from '../services/answerLength';
import { CodeBlock, splitAnswer } from '../services/answerCode';
import './assistant.css';

interface Answer {
  question: string;
  length: AnswerLength;
  text: string;
  time: string;
  blocks?: CodeBlock[];
  spoken?: boolean;
  pending?: boolean;
  failed?: boolean;
}
type Draft = Pick<Answer, 'text' | 'blocks'>;
type Panel = 'assistant' | 'transcript' | 'activity' | 'settings' | 'share';
const clock = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const format = (value: number) => String(value).padStart(2, '0');
const desktop = (window as any).electronAPI;

function CopyButton({ label, value }: { label: string; value: string }) {
  const [status, setStatus] = useState('');
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(''), 2000);
    return () => clearTimeout(timer);
  }, [status]);
  return <button type="button" aria-live="polite" onClick={async () => {
    try {
      await navigator.clipboard.writeText(value);
      setStatus('Copied');
    } catch { setStatus('Copy failed'); }
  }}>
    {status === 'Copied' ? <Check/> : <Copy/>}{status || label}
  </button>;
}

const AnswerBody = memo(function AnswerBody({ answer }: { answer: Answer }) {
  const [expanded, setExpanded] = useState(false);
  const preview = answerPreview(answer.text, answer.length);
  return <>
    <div>{expanded ? answer.text : preview}</div>
    {preview !== answer.text && <button className="cc-soft" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Show less' : 'Show full answer'}
    </button>}
    {answer.blocks?.map(({ content, language }, i) =>
      <div className="cc-code" key={i}>
        <details open={answer.length !== 'short' || !answer.text}>
          <summary>{language}</summary>
          <pre><code>{content}</code></pre>
        </details>
        <CopyButton label="Copy code" value={content}/>
      </div>)}
  </>;
});

async function captureBrowser() {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Open the app over HTTPS or localhost to capture a screen.');
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    if (!video.videoWidth) throw new Error('The selected window has no video. Choose a different source.');
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 2560 / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally { stream.getTracks().forEach(t => t.stop()); }
}

export default function AssistantOverlay() {
  const [settings, setSettings] = useState(readSettings);
  const [panel, setPanel] = useState<Panel>(() => new URLSearchParams(location.search).has('share') ? 'share' : 'assistant');
  const [tab, setTab] = useState<Tab>('Sound');
  const [input, setInput] = useState('');
  const [image, setImage] = useState('');
  const [resume, setResume] = useState('');
  const [options, setOptions] = useState<AssistantOptions>();
  const [optionsError, setOptionsError] = useState('');
  const [reload, setReload] = useState(0);
  const choices = modelChoices(options);
  const [model, setModel] = useState('');
  const [nativeOpacity, setNativeOpacity] = useState(!!desktop?.setWindowOpacity && desktop.platform === 'win32');
  const retry = useRef<{ id: number; question: string; screenshot: string; draft?: Draft }>();
  const [history, setHistory] = useState<Answer[]>([]);
  const [index, setIndex] = useState(0);
  const [captions, setCaptions] = useState<{ source: string; text: string; time: string }[]>([]);
  const [notice, setNotice] = useState('');
  const composer = useRef<HTMLInputElement>(null);
  const answerCount = useRef(0);
  const requests = useRef(new Set<AbortController>());
  const transcript = useRef<HTMLDivElement>(null);
  const share = useScreenShare();
  const sharing = !!share.localStream || share.status === 'connecting';
  const current = history[index];
  const voice = useVoice(settings, (text, source) => {
    setCaptions(previous => [...previous, { text, source: sources[source], time: clock() }]);
    if (settings.autoAnswer) void ask(text, '', undefined, true);
    else if (!input && !image) setInput(text);
  });
  const listening = voice.state === 'live';
  const paused = voice.state === 'paused';

  function patch(changes: Partial<Preferences>) {
    const next = { ...settings, ...changes };
    if (next.source !== settings.source || next.device !== settings.device ||
        next.language !== settings.language || next.pauseMs !== settings.pauseMs) {
      const resumeListening = listening && next.source !== settings.source;
      voice.stop();
      voice.clearError();
      setNotice('');
      if (resumeListening) voice.start(false, next);
    }
    setSettings(next);
    const { instructions, speechTerms, ...preferences } = next;
    localStorage.setItem('cc:preferences:v1', JSON.stringify(preferences));
  }

  function open(target: Panel) {
    if (voice.state === 'testing' || voice.state === 'starting') voice.stop();
    setPanel(target);
  }

  function openSound() {
    setTab('Sound');
    open('settings');
  }

  function editQuestion(text: string) {
    setInput(text);
    open('assistant');
    composer.current?.focus();
  }

  async function ask(question: string, screenshot = '', draft?: Draft, spoken = false) {
    retry.current = undefined;
    const id = answerCount.current++;
    const time = clock();
    const label = question || settings.vision;
    const length = settings.answerLength;
    const item = { question: label, length, spoken, time, text: '', pending: true };
    setHistory(previous => [...previous, item]);
    setIndex(id);
    const controller = new AbortController();
    requests.current.add(controller);
    const preference = [
      settings.persona, settings.tone + ' tone',
      settings.language === 'auto' ? 'Answer in the question’s language' : 'Answer in ' + languages[settings.language],
      settings.instructions, lengthGuidance[length],
    ].filter(Boolean).join('. ');
    function update(changes: Partial<Answer>) {
      if (controller.signal.aborted) return;
      setHistory(previous => previous.map((answer, i) => i === id ? { ...item, ...changes, pending: false } : answer));
    }
    try {
      if (screenshot && model && !options?.providers) {
        throw new Error('This backend only supports Auto for screenshots. Choose Auto or update the server.');
      }
      const capture = screenshot ? await screenPayload(screenshot, !!options?.imageFormats?.includes('jpeg')) : '';
      // Rewrites use the existing explanation, never a second screenshot upload.
      const prompt = preference + '\n\n' + label + (draft
        ? '\nRewrite this previous answer at the selected length. Keep the facts and omit code.\n' + draft.text
        : '');
      const { data } = await api.post(screenshot ? '/assistant/analyze-screen' : '/assistant/ask', {
        useResume: settings.useResume, model, answerLength: length,
        ...(screenshot ? { image: capture, userInstruction: prompt } : { question: prompt }),
      }, { signal: controller.signal, timeout: 75000 });
      const result = screenshot ? data?.analysis : data?.answer;
      const parsed = splitAnswer(result?.hint || result?.text || '', result?.codeSnippet || result?.code);
      if (!parsed.text && !parsed.blocks.length) throw new Error('No answer returned. Check the backend version or choose a different model.');
      update({
        question: screenshot && !question ? result.questionDetected || label : label,
        text: parsed.text, blocks: draft ? draft.blocks : parsed.blocks,
      });
    } catch (error: any) {
      if (controller.signal.aborted) return;
      if (id === answerCount.current - 1) retry.current = { id, question, screenshot, draft };
      update({ failed: true, text: requestFailure(error, screenshot ? 'Screen analysis' : 'AI answer') });
    } finally {
      requests.current.delete(controller);
    }
  }

  function clearSession() {
    voice.stop();
    requests.current.forEach(controller => controller.abort());
    retry.current = undefined;
    answerCount.current = 0;
    setIndex(0);
    setHistory([]);
    setCaptions([]);
    setInput('');
    setImage('');
    open('assistant');
  }

  function showImage(value: string) {
    if (!value) return setNotice('Could not capture the screen. Check screen recording permissions and try again.');
    setImage(value.startsWith('data:') ? value : 'data:image/png;base64,' + value);
    setPanel('assistant');
  }

  async function capture() {
    setNotice('');
    if (desktop) return desktop.triggerScreenCapture();
    try { showImage(await captureBrowser()); }
    catch (error: any) {
      if (error.name !== 'NotAllowedError') setNotice(error.message);
    }
  }

  function move(step: number) {
    setPanel('assistant');
    setIndex(i => Math.max(0, Math.min(answerCount.current - 1, i + step)));
  }

  useEffect(() => {
    const abort = new AbortController();
    api.get('/resume/latest', { signal: abort.signal }).then(({ data }) => setResume(current => current || (typeof data?.originalName === 'string' ? data.originalName : ''))).catch(() => {});
    desktop?.onScreenCapture(showImage);
    desktop?.onNavigatePrev(() => move(-1));
    desktop?.onNavigateNext(() => move(1));
    function shortcuts(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setImage('');
        setPanel('assistant');
      }
      if (desktop || !(event.ctrlKey || event.metaKey)) return;
      if (event.key === 'Enter') { event.preventDefault(); void capture(); }
      if (event.key === '[' || event.key === ']') { event.preventDefault(); move(event.key === '[' ? -1 : 1); }
    }
    window.addEventListener('keydown', shortcuts);
    return () => {
      abort.abort();
      requests.current.forEach(controller => controller.abort());
      window.removeEventListener('keydown', shortcuts);
      for (const channel of ['screen-captured', 'navigate-prev', 'navigate-next']) desktop?.removeListener(channel);
    };
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    setOptionsError('');
    api.get<AssistantOptions>('/assistant/options', { signal: abort.signal, timeout: 45000 })
      .then(({ data }) => {
        if (!Array.isArray(data?.models)) throw new Error('Invalid model list. Check the backend version.');
        setOptions(data);
        setModel(previous => data.models.includes(previous) ? previous : '');
        if (!data.models.length) setOptionsError('No AI provider is configured on the server.');
      }).catch(error => {
        if (!abort.signal.aborted) setOptionsError(requestFailure(error, 'Model list'));
      });
    return () => abort.abort();
  }, [reload]);

  useEffect(() => {
    if (nativeOpacity) desktop.setWindowOpacity(settings.opacity / 100).catch(() => setNativeOpacity(false));
  }, [settings.opacity, nativeOpacity]);

  useEffect(() => () => {
    if (desktop?.setWindowOpacity && desktop.platform === 'win32') void desktop.setWindowOpacity(1).catch(() => {});
  }, []);

  useEffect(() => {
    if (panel === 'transcript' && transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [panel, captions]);

  useEffect(() => {
    if ((panel !== 'settings' || tab !== 'Sound') && voice.state === 'testing') voice.stop();
  }, [panel, tab, voice.state, voice.stop]);

  const errors = voice.error || notice || voice.warning || (panel !== 'share' && share.errorMsg);
  const activity = panel === 'activity';
  const SourceIcon = settings.source === 'mic' ? Mic : settings.source === 'both' ? AudioLines : Volume2;
  const toggleListen = () => {
    if (!paused) return voice.pause();
    setNotice('');
    if (options?.speech === false) {
      setNotice('Speech is unavailable. Configure Groq, OpenAI or Gemini on the updated backend. You can still test input in Settings.');
      return;
    }
    voice.start();
  };

  return <div className={'cc-shell ' + (desktop ? 'cc-native' : 'cc-web')} data-theme={settings.theme}
    style={{ '--cc-opacity': nativeOpacity ? 1 : settings.opacity / 100, '--cc-size': settings.font + 'px' } as React.CSSProperties}>
    <main className="cc-window">
      <header className="cc-card cc-toolbar">
        {desktop ? <button className="cc-close" aria-label="Quit CareerCopilot" title="Quit CareerCopilot"
          onClick={() => desktop.requestQuit ? desktop.requestQuit() : setNotice('Quit from the system tray and restart the updated desktop app.')}><X/></button>
          : <Link className="cc-close" aria-label="Close assistant" title="Back to dashboard" to="/dashboard"><X/></Link>}
        <div className="cc-brand"><span className="cc-logo"><AudioLines/></span><span>CareerCopilot</span></div>
        <GripVertical className="cc-grip"/>
        <button className="cc-listen" data-live={!paused} onClick={toggleListen} aria-label={paused ? 'Start listening' : 'Pause listening'}>
          {paused ? <Play/> : <Pause/>}
          {paused ? 'Listen' : voice.state === 'testing' ? 'Testing' : listening ? 'Live' : 'Starting'}
        </button>
        <span className="cc-time">{format(Math.floor(voice.seconds / 60))}:{format(voice.seconds % 60)}</span>
        <button className="cc-soft" onClick={capture} title="Preview screenshot (Ctrl + Enter)" aria-label="Analyze screen">
          <Scan/><span>Analyze</span>
        </button>
        <button aria-label="Screen sharing" className={sharing ? 'cc-live' : ''} title="Screen sharing" aria-pressed={panel === 'share'} onClick={() => open(panel === 'share' ? 'assistant' : 'share')}>
          <MonitorUp/><span>{sharing ? 'Sharing' : 'Share'}</span>
        </button>
        {sharing && <button className="cc-stop" aria-label="Stop screen sharing" title="Stop sharing" onClick={share.stopScreenShare}><Square/></button>}
        <div className="cc-spacer"/>
        <button aria-label="Activity" title="Activity" aria-pressed={activity} onClick={() => open(activity ? 'assistant' : 'activity')}><History/></button>
        <button aria-label="Settings" title="Settings" aria-pressed={panel === 'settings'} onClick={() => open(panel === 'settings' ? 'assistant' : 'settings')}><Settings2/></button>
        {desktop && <button title="Hide window (Ctrl + /)" aria-label="Hide window" onClick={() => desktop.hideOverlayWindow()}><Minus/></button>}
      </header>

      <section className="cc-card cc-body">
        {!errors && optionsError && <div role="alert" className="cc-error">{optionsError}
          <button onClick={() => setReload(value => value + 1)}>Retry</button>
        </div>}
        {errors && <div role="alert" className="cc-error">{errors}
          <button aria-label="Dismiss" onClick={() => { voice.clearError(); setNotice(''); if (share.errorMsg) share.stopScreenShare(); }}><X/></button>
        </div>}
        {panel === 'assistant' || panel === 'transcript' ? <>
          <div className="cc-row cc-top">
            <div className="cc-inline">
              <button aria-pressed={panel === 'assistant'} onClick={() => open('assistant')}><Sparkles/>Assistant</button>
              <button aria-pressed={panel === 'transcript'} onClick={() => open('transcript')}><Captions/>Transcript{captions.length ? ' · ' + captions.length : ''}</button>
            </div>
            <div className="cc-inline">
              {voice.busy && <small role="status">Transcribing…</small>}
              {listening && <meter aria-label="Input level" value={voice.level} max={100}/>}
              <label className="cc-source" title="Audio source">
                <SourceIcon/>
                <select aria-label="Audio source" value={settings.source} disabled={voice.state === 'starting'}
                  onChange={e => patch({ source: e.target.value as Source })}>
                  {Object.entries(sources).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </select>
                <ChevronDown/>
              </label>
              <label className="cc-opacity" title={'Overlay opacity ' + settings.opacity + '%'}>
                <input aria-label="Overlay opacity" type="range" min="30" max="100" value={settings.opacity}
                  onChange={e => patch({ opacity: Number(e.target.value) })}/>
                <output>{settings.opacity}%</output>
              </label>
            </div>
          </div>

          {panel === 'transcript' ? <div className="cc-scroll" ref={transcript}>
            {!captions.length && <p className="cc-hint">{listening ? 'Listening for speech. Captions appear after a pause.' : 'Start listening to see your transcript here.'}</p>}
            {captions.map(({ text, source, time }, i) =>
              <div className="cc-line" key={i}><small>{time} · {source}</small><p>{text}</p>
                <button onClick={() => editQuestion(text)}><Pencil/>Edit and ask</button>
              </div>)}
          </div> : <div className="cc-scroll cc-feed" key={index} aria-live="polite">
            {!current ? <div className="cc-welcome">
              <div className="cc-symbol"><AudioLines/></div>
              <h1>{listening ? 'Listening to ' + sources[settings.source].toLowerCase() : 'Ready to practise?'}</h1>
              <p>{listening ? 'Pause briefly after speaking. Watch the input meter and Transcript tab.' : 'Choose an audio source and press Listen, or type a question below.'}</p>
              <div className="cc-inline">
                <button className="cc-primary" onClick={toggleListen}>{paused ? <Play/> : <Pause/>}{paused ? 'Start listening' : 'Pause'}</button>
                <button className="cc-outline" onClick={openSound}><Settings2/>Set up audio</button>
              </div>
              <small>Live audio goes to the transcription service. Test input stays on this device.</small>
            </div> : <>
              <div className="cc-row cc-prompt">
                {current.text && !current.pending && !current.failed && current.length !== settings.answerLength &&
                  <button className="cc-soft" onClick={() => void ask(current.question, '', current)}>
                    Rewrite · {answerLengths[settings.answerLength]}
                  </button>}
                <div className="cc-question">{current.question}</div>
              </div>
              {current.pending ? <p className="cc-inline cc-hint"><LoaderCircle className="animate-spin"/>Thinking…</p> :
                <article className={'cc-answer' + (current.failed ? ' cc-failure' : '')}>
                  {current.failed ? current.text : <AnswerBody answer={current}/>}
                  <div className="cc-row">
                    <small>{current.time} · {answerLengths[current.length]}</small>
                    {current.spoken && <button onClick={() => editQuestion(current.question)}><Pencil/>Edit question</button>}
                    {current.failed && retry.current?.id === index && <button onClick={() => {
                      const request = retry.current;
                      if (request) void ask(request.question, request.screenshot, request.draft, !!current.spoken);
                    }}>{retry.current.screenshot ? 'Retry screenshot' : 'Retry'}</button>}
                    <CopyButton label="Copy all" value={[current.text, ...(current.blocks || []).map(block => block.content)].filter(Boolean).join('\n\n')}/>
                  </div>
                </article>}
            </>}
          </div>}
        </> : <>
          <div className="cc-row cc-top">
            <strong>{activity ? 'Activity' : panel === 'share' ? 'Screen sharing' : 'Settings'}</strong>
            <div className="cc-spacer"/>
            {activity && (history.length > 0 || captions.length > 0) && <button className="cc-muted" onClick={clearSession}><Trash2/>Clear session</button>}
            <button aria-label="Close panel" onClick={() => open('assistant')}><X/></button>
          </div>
          {panel === 'settings' ? <PreferencesPanel {...{ tab, settings, patch, voice, resume, setResume }} groqSpeech={!!options?.groqSpeech} selectTab={setTab}/> :
            panel === 'share' ? <SharePanel share={share}/> :
              <div className="cc-scroll">
                {!history.length && <p className="cc-hint">Questions and answers for this session will appear here.</p>}
                {history.map((entry, i) => <button className="cc-record" key={i}
                  onClick={() => { setIndex(i); open('assistant'); }}><FileText/><span>{entry.question}</span><small>{entry.time}</small><ChevronRight/></button>)}
              </div>}
        </>}
      </section>

      {image && <div className="cc-card cc-preview">
        <img alt="Screenshot preview" src={image}/>
        <span>{!options?.providers && model ? 'Choose Auto for screenshots on this backend.' : 'Screenshot attached. Send to analyze with AI.'}</span>
        <button aria-label="Discard screenshot" onClick={() => setImage('')}><X/></button>
      </div>}
      <form className="cc-card cc-compose" onSubmit={e => {
        e.preventDefault();
        if (!input.trim() && !image) return;
        void ask(input.trim(), image);
        setInput('');
        setImage('');
        open('assistant');
      }}>
        <button type="button" aria-label="Previous answer" disabled={!index} onClick={() => move(-1)}><ChevronLeft/></button>
        <span className="cc-count">{current ? index + 1 : 0}/{history.length}</span>
        <button type="button" aria-label="Next answer" disabled={index >= history.length - 1} onClick={() => move(1)}><ChevronRight/></button>
        <input ref={composer} aria-label="Question" value={input} onChange={e => setInput(e.target.value)} maxLength={5000}
          placeholder={image ? settings.vision : 'Ask a question…'}/>
        <select aria-label="Answer length" title={lengthGuidance[settings.answerLength]} value={settings.answerLength}
          onChange={e => patch({ answerLength: readAnswerLength(e.target.value) })}>
          {Object.entries(answerLengths).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select value={model} aria-label="Answer model" title="Answer model" onChange={e => setModel(e.target.value)}>
          <option value="">Auto</option>
          {choices.map(({ id, label, model: value }) => <option key={id} disabled={!value} value={value || 'off-' + id}>
            {label}{value ? '' : options ? ' · not configured' : optionsError ? ' · unavailable' : ' · checking'}
          </option>)}
        </select>
        <button type="submit" className="cc-primary" aria-label="Send" disabled={!input.trim() && !image}><ArrowUp/></button>
      </form>
    </main>
  </div>;
}
