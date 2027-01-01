import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';

function simulate(pauseMs = 1000) {
  const audio = [];
  let Processor;
  class AudioWorkletProcessor {
    port = { postMessage: message => { if ('final' in message) audio.push(message); } };
  }
  const source = readFileSync(new URL('../public/speech-processor.js', import.meta.url), 'utf8');
  runInNewContext(source, {
    AudioWorkletProcessor, sampleRate: 16000,
    registerProcessor: (_, Type) => { Processor = Type; },
  });
  const worker = new Processor({ processorOptions: { pauseMs } });
  function feed(ms, level = 0) {
    const block = new Float32Array(128).fill(level);
    for (let i = 0; i < ms; i += 8) worker.process([[block]]);
  }
  return { audio, feed };
}

test('silence and short clicks are not uploaded', () => {
  const { feed, audio } = simulate();
  feed(5000);
  feed(32, 0.7);
  feed(1500);
  assert.equal(audio.length, 0);
});

test('short pauses keep a question intact and preserve its quiet onset', () => {
  const { feed, audio } = simulate(1200);
  feed(400, 0.002);
  feed(400, 0.4);
  feed(1104);
  assert.equal(audio.length, 0);
  feed(400, 0.4);
  feed(1200);
  assert.equal(audio.length, 1);
  assert.equal(audio[0].final, true);
  assert.ok(audio[0].samples[0] > 0);
  assert.ok(audio[0].samples.length < 16000 * 3);
});

test('continuous audio is bounded and eventually produces a final section', () => {
  const { feed, audio } = simulate();
  feed(31000, 0.12);
  feed(1200);
  assert.deepEqual(audio.map(item => item.final), [false, false, true]);
  assert.ok(audio.every(item => item.samples.length <= 15 * 16000));
});

test('pause immediately following a full buffer still finalizes the transcript', () => {
  const { feed, audio } = simulate();
  feed(14744, 0.12);
  feed(1200);
  assert.deepEqual(audio.map(item => item.final), [false, true]);
});
