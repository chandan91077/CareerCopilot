import { useState } from 'react';
import { api, failure, PageTitle, State, useAdmin, useResource } from '../components/layout/AdminLayout';

type Prompt = { key: string; name: string; content: string; updatedBy: string };

function Template({ prompt, owner }:{ prompt: Prompt; owner: boolean }) {
  const [text, setText] = useState(prompt.content);
  const [original, setOriginal] = useState(prompt.content);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!window.confirm('Apply these changes to ' + prompt.name + ' for all users?')) return;
    setBusy(true);
    try {
      const { data } = await api.put('/admin/prompts', { key: prompt.key, content: text });
      setOriginal(text); setMessage(data.logged ? 'Saved' : 'Saved · activity log unavailable');
    } catch (e) { setMessage(failure(e)); }
    finally { setBusy(false); }
  }
  return <section className="ad-card ad-template">
    <h2>{prompt.name}</h2><textarea aria-label={prompt.name} rows={7} readOnly={!owner || busy} maxLength={20000}
      value={text} onChange={e => { setText(e.target.value); setMessage(''); }}/>
    <div className="ad-between"><small role="status">{message || prompt.updatedBy}</small>
      {owner && <button className="ad-primary" disabled={busy || !text.trim() || text === original} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</button>}</div>
  </section>;
}

export default function AdminPrompts() {
  const { session } = useAdmin();
  const { data, error, reload } = useResource<Prompt[]>('prompts');
  return <><PageTitle title="AI prompts" subtitle={session.owner ? 'These templates apply to all users.' : 'Only the owner can edit templates.'} reload={reload}/>
    {data ? data.map(prompt => <Template key={prompt.key} prompt={prompt} owner={session.owner}/>) : <State error={error} reload={reload}/>}</>;
}
