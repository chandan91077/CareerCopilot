import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// CI uses Node 20, which cannot import TypeScript directly.
const source = readFileSync(new URL('../src/services/answerLength.ts', import.meta.url), 'utf8');
const js = ts.transpile(source, { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext });
const { readAnswerLength, answerPreview } = await import('data:text/javascript,' + encodeURIComponent(js));

test('new interviews start short and existing preferences survive migration', () => {
  for (const [value, expected] of [[undefined, 'short'], ['Concise', 'short'], ['Balanced', 'medium'],
    ['Detailed', 'long'], ['unknown', 'short']]) {
    assert.equal(readAnswerLength(value), expected);
    assert.equal(readAnswerLength(expected), expected);
  }
});

test('short previews keep complete sentences and leave ordinary answers intact', () => {
  const first = 'An index speeds up lookups. It takes extra storage.';
  assert.equal(answerPreview(first, 'short'), first);
  assert.equal(answerPreview(first + ' Writes can also be slower.', 'short'), first);
  assert.equal(answerPreview('यह एक भाषा है। इसे सीखना आसान है। इसका एक उदाहरण है।', 'short'),
    'यह एक भाषा है। इसे सीखना आसान है।');
  const oversized = 'I use a unique index. ' + 'more '.repeat(45);
  assert.equal(answerPreview(oversized, 'short'), 'I use a unique index.');
});

test('prose previews respect word limits even without punctuation', () => {
  const words = 'explanation '.repeat(149) + 'end';
  for (const [length, max] of [['short', 40], ['medium', 100]]) {
    const preview = answerPreview(words, length);
    assert.equal(preview.split(/\s+/).length, max);
    assert.ok(preview.endsWith('…'));
  }
  assert.equal(answerPreview(words, 'long'), words);
});
