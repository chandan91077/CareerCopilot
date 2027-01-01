import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

async function load(name) {
  const source = readFileSync(new URL('../src/services/' + name + '.ts', import.meta.url), 'utf8');
  const js = ts.transpile(source, { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext });
  return import('data:text/javascript,' + encodeURIComponent(js));
}
const { splitAnswer } = await load('answerCode');
const { encodeWave } = await load('voice');

test('copyable blocks exclude the explanation and Markdown, preserving indentation', () => {
  const answer = splitAnswer('Install dependencies.\n```bash\nnpm install\n```\n', '```python\r\nif ok:\r\n    run()\r\n```');
  assert.equal(answer.text, 'Install dependencies.');
  assert.deepEqual(answer.blocks, [
    { language: 'bash', content: 'npm install' },
    { language: 'python', content: 'if ok:\r\n    run()' },
  ]);
  assert.deepEqual(splitAnswer('Try it', '  x = 3').blocks, [{ language: 'Code', content: '  x = 3' }]);
  assert.equal(splitAnswer('No code').blocks.length, 0);
  assert.equal(splitAnswer('```js\ncall()\n```', 'call()').blocks.length, 1);
});

test('quiet microphone phrases gain volume and loud peaks keep their shape', async () => {
  const wave = async values => new Int16Array(await encodeWave(Float32Array.from(values), 16000, true).arrayBuffer(), 44);
  const quiet = await wave([0, 0.002, -0.01]);
  assert.equal(quiet[0], 0);
  assert.ok(quiet[1] > 320 && quiet[2] < -1600);
  const loud = await wave([2, 1, -2]);
  assert.ok(loud[0] < 32767 && Math.abs(loud[0] - 2 * loud[1]) <= 1);
  assert.equal(loud[0], -loud[2]);
});
