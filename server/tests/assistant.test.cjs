const test = require('node:test');
const assert = require('node:assert/strict');
const OpenAI = require('openai');
const { OpenAIService } = require('../dist/services/openai.service');
const { assistantOptions } = require('../dist/services/assistantProviders');

const keys = ['OPENAI_API_KEY','ANTHROPIC_API_KEY','GEMINI_API_KEY','GROQ_API_KEY','GROK_API_KEY',
  'OPENAI_MODEL','ANTHROPIC_MODEL','GEMINI_MODEL','GROQ_MODEL','GROQ_VISION_MODEL'];
function prepare(t, names = []) {
  const values = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  for (const key of names) process.env[key + '_API_KEY'] = 'example-only-' + key;
  t.after(() => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const calls = [];
  t.mock.method(OpenAI.prototype, 'post', async function(path, { body }) {
    calls.push({ baseURL: this.baseURL, path, body });
    const content = JSON.stringify({ text: 'Typed answer', hint: 'Image answer' });
    return { choices: [{ message: { content } }] };
  });
  return calls;
}
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

test('no provider keys are exposed or advertised when missing', async t => {
  const calls = prepare(t);
  assert.deepEqual(assistantOptions().models, []);
  assert.equal(assistantOptions().speech, false);
  await assert.rejects(OpenAIService.analyzeScreen(png, ''), { status: 503 });
  await assert.rejects(OpenAIService.answerAssistantQuery('A', '', 'unknown'), { status: 400 });
  assert.equal(calls.length, 0);
});

test('manual text and screenshot choices use the requested provider and its vision model', async t => {
  const calls = prepare(t, ['OPENAI', 'ANTHROPIC', 'GEMINI', 'GROQ']);
  const options = assistantOptions();
  assert.equal(options.models.length, 4);
  assert.ok(!JSON.stringify(options).includes('example-only'));
  const domains = { openai: 'api.openai.com', anthropic: 'api.anthropic.com',
    gemini: 'generativelanguage.googleapis.com', groq: 'api.groq.com' };
  for (const { id, model, visionModel } of options.providers) {
    const answer = await OpenAIService.answerAssistantQuery('What is Python?', '', model);
    assert.equal(answer.text, 'Typed answer');
    assert.equal(calls.at(-1).body.model, model);
    assert.equal(new URL(calls.at(-1).baseURL).host, domains[id]);
    const reply = await OpenAIService.analyzeScreen(png, '', 'Explain this', model);
    assert.equal(reply.hint, 'Image answer');
    assert.equal(calls.at(-1).body.model, visionModel);
    assert.equal(calls.at(-1).body.messages[1].content[1].image_url.url, png);
    assert.equal(new URL(calls.at(-1).baseURL).host, domains[id]);
  }
  assert.equal(calls.length, 8);
});

test('manual 429 stays with the chosen model, Auto recovers with the next provider', async t => {
  prepare(t, ['GEMINI','ANTHROPIC']);
  const calls = [];
  OpenAI.prototype.post.mock.mockImplementation(async function() {
    calls.push(this.baseURL);
    if (this.baseURL.includes('googleapis')) throw Object.assign(new Error('sensitive'), { status: 429 });
    return { choices: [{ message: { content: 'Plain language answer' } }] };
  });
  const first = assistantOptions().models[0];
  await assert.rejects(OpenAIService.analyzeScreen(png, '', '', first),
    err => err.status === 429 && !err.message.includes('sensitive'));
  assert.equal(calls.length, 1);
  assert.equal((await OpenAIService.analyzeScreen(png, '')).hint, 'Plain language answer');
  assert.equal(calls.length, 3);
});

test('Gemini-only deployment transcribes WAV with no other speech key', async t => {
  prepare(t, ['GEMINI']);
  const buffer = Buffer.from('RIFF-test');
  const fn = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"text":"What is Python?"}' }] } }] }),
  }));
  assert.equal(assistantOptions().speech, true);
  assert.equal(await OpenAIService.transcribeAudio(buffer, 'speech.wav'), 'What is Python?');
  const [url, request] = fn.mock.calls[0].arguments;
  assert.equal(new URL(url).host, 'generativelanguage.googleapis.com');
  assert.equal(JSON.parse(request.body).contents[0].parts[1].inlineData.data, buffer.toString('base64'));
});

test('a rejected Whisper key is reported safely, with no unrequested Gemini upload', async t => {
  prepare(t, ['GROQ','GEMINI']);
  OpenAI.prototype.post.mock.mockImplementation(async () => { throw Object.assign(new Error('private'), { status: 401 }); });
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected'); });
  await assert.rejects(OpenAIService.transcribeAudio(Buffer.from('RIFF-test'), 'speech.wav'),
    err => err.status === 502 && /key/.test(err.message) && !err.message.includes('private'));
  assert.equal(fetch.mock.callCount(), 0);
});

test('typed, spoken and screen answers use the selected length for prose', async t => {
  const calls = prepare(t, ['OPENAI']);
  const budgets = [];
  for (const [length, guidance] of [
    ['short', /1–2 natural sentences, at most 40 words/],
    ['medium', /60–100 words/],
    ['long', /150–250 words/],
  ]) {
    await OpenAIService.answerAssistantQuery('Explain encapsulation', '', '', length);
    await OpenAIService.analyzeScreen(png, '', 'Explain the question', '', length);
    const [text, screen] = calls.slice(-2).map(call => call.body);
    assert.match(text.messages[0].content, /"text" field/);
    assert.match(screen.messages[0].content, /"hint" field/);
    for (const body of [text, screen]) assert.match(body.messages[0].content, guidance);
    assert.equal(text.max_tokens, screen.max_tokens);
    budgets.push(text.max_tokens);
  }
  assert.ok(budgets[0] < budgets[1] && budgets[1] < budgets[2]);
  assert.equal(calls.length, 6);
});

test('missing length respects older clients and invalid lengths never reach a provider', async t => {
  const calls = prepare(t, ['OPENAI']);
  await OpenAIService.answerAssistantQuery('Concise length. What is SQL?', '');
  assert.match(calls[0].body.messages[0].content, /Follow the requested length/);
  for (const length of ['invalid', '__proto__', ['long'], 42, null]) {
    await assert.rejects(OpenAIService.answerAssistantQuery('Question', '', '', length), { status: 400 });
    await assert.rejects(OpenAIService.analyzeScreen(png, '', '', '', length), { status: 400 });
  }
  assert.equal(calls.length, 1);
});

test('speech sends vocabulary and explicit language, using full Groq Whisper only on request', async t => {
  prepare(t, ['GROQ']);
  const { Transcriptions } = require('openai/resources/audio/transcriptions');
  const sent = [];
  t.mock.method(Transcriptions.prototype, 'create', async options => {
    sent.push(options);
    return { text: 'An unrelated phrase.' };
  });
  assert.equal(assistantOptions().groqSpeech, true);
  const file = Buffer.from('RIFFtest');
  const text = await OpenAIService.transcribeAudio(file, 'speech.wav', 'en',
    { terms: 'OOPs, SQL, Node.js', highAccuracy: true });
  assert.equal(text, 'An unrelated phrase.');
  assert.equal(sent[0].model, 'whisper-large-v3');
  assert.equal(sent[0].prompt, 'OOPs, SQL, Node.js');
  assert.equal(sent[0].language, 'en');
  await OpenAIService.transcribeAudio(file, 'speech.wav');
  assert.equal(sent[1].model, 'whisper-large-v3-turbo');
  assert.ok(!('language' in sent[1]) && !('prompt' in sent[1]));
});

test('a Bash-only response retains its fence so the client can separate code', async t => {
  prepare(t, ['OPENAI']);
  const content = '```bash\nnpm test\n```';
  OpenAI.prototype.post.mock.mockImplementation(async () => ({ choices: [{ message: { content } }] }));
  assert.equal((await OpenAIService.answerAssistantQuery('Show command', '')).text, content);
});
