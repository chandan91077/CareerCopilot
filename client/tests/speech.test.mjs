import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';

function simulate(pauseMs = 1000, threshold) {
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
  const worker = new Processor({ processorOptions: { pauseMs, threshold } });
  function feed(ms, level = 0) {
    const block = new Float32Array(128).fill(level);
    for (let i = 0; i < ms; i += 8) worker.process(level === null ? [[]] : [[block]]);
  }
  return { audio, feed, finish: () => worker.port.onmessage({ data: 'finish' }) };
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

test('quiet system playback followed by empty loopback blocks finalizes speech', () => {
  const { audio, feed } = simulate(1000, 0.0015);
  feed(600, 0.002);
  feed(1300, null);
  assert.equal(audio.length, 1);
  assert.equal(audio[0].final, true);
  assert.ok(audio[0].samples.some(sample => sample > 0));
});

test('idle loopback and low background noise do not create requests', () => {
  const { audio, feed } = simulate(1000, 0.0015);
  feed(5000, null);
  feed(1800, 0.0003);
  feed(1500, null);
  assert.equal(audio.length, 0);
});

test('the microphone retains half a second of quiet speech before a louder word', () => {
  const { audio, feed } = simulate();
  feed(1000, 0);
  feed(496, 0.001);
  feed(400, 0.004);
  feed(1200);
  assert.equal(audio.length, 1);
  const samples = audio[0].samples;
  assert.equal(samples.filter(value => value > 0 && value < 0.002).length, 496 * 16);
  assert.equal(samples.filter(value => value > 0.003).length, 400 * 16);
});

test('no silence is inserted at a 15-second boundary, even if only the end of a word remains', () => {
  const { audio, feed } = simulate();
  feed(15048, 0.1);
  feed(1200);
  assert.equal(audio.length, 2);
  assert.ok(audio[1].samples[0] > 0);
  assert.equal(audio[0].samples.length + audio[1].samples.length, (15048 + 320) * 16);
  assert.equal(audio[1].final, true);
});

test('pressing Pause immediately after speaking flushes only the recorded phrase', () => {
  const { audio, feed, finish } = simulate();
  feed(600, 0.1);
  finish();
  finish();
  feed(1800, 0.3);
  assert.equal(audio.length, 1);
  assert.equal(audio[0].samples.length, 600 * 16);
  assert.equal(audio[0].final, true);
});

test('silence at a full 30 seconds only signals completion', () => {
  const { audio, feed } = simulate();
  feed(30000, 0.08);
  feed(1200);
  assert.equal(audio.length, 3);
  assert.equal(audio[2].final, true);
  assert.equal(audio[2].samples, undefined);
});
