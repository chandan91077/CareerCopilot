import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { build, resolveConfig } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const builder = JSON.parse(readFileSync(resolve(root, '../desktop/electron-builder.json'), 'utf8'));

test('Vercel excludes live tools and Electron packages the dedicated renderer', async t => {
  // Tailwind resolves its config relative to the npm script's working directory.
  const cwd = process.cwd();
  t.after(() => process.chdir(cwd));
  process.chdir(root);
  for (const mode of ['production', 'desktop']) {
    const config = { root, mode, logLevel: 'error', build: { write: false, minify: false } };
    const resolved = await resolveConfig(config, 'build');
    const desktop = mode === 'desktop';
    assert.equal(resolved.build.outDir, desktop ? 'dist-desktop' : 'dist');
    assert.equal(Boolean(resolved.publicDir), desktop);
    if (desktop) {
      const renderer = builder.files.find(entry => entry.to === 'dist');
      assert.equal(resolve(root, '../desktop', renderer.from), resolve(root, resolved.build.outDir));
    }
    const { output } = await build(config);
    const modules = output.flatMap(item => item.type === 'chunk' ? Object.keys(item.modules) : []);
    for (const name of ['AssistantOverlay.tsx', 'ScreenShareViewer.tsx', 'useScreenShare.ts', 'useVoice.ts']) {
      assert.equal(modules.some(id => id.endsWith('/' + name)), desktop, mode + ' ' + name);
    }
    if (!desktop) {
      for (const name of ['Dashboard.tsx', 'Settings.tsx', 'AdminLayout.tsx']) {
        assert.ok(modules.some(id => id.endsWith('/' + name)), name);
      }
    }
  }
});
