// Run with the system Node runtime. Keep the dev server alive only while Electron runs.
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const client = fileURLToPath(new URL('./', import.meta.url));
const desktop = fileURLToPath(new URL('../desktop/', import.meta.url));
const requireDesktop = createRequire(new URL('../desktop/package.json', import.meta.url));

async function launch() {
  const electron = requireDesktop('electron');
  process.chdir(client);
  if (!existsSync('node_modules/vite/package.json')) {
    console.log('[desktop] Installing client dependencies for the first launch…');
    // npm_execpath works with spaces in the checkout path and with npm.cmd on Windows.
    execFileSync(process.execPath, [process.env.npm_execpath, '--prefix', client,
      existsSync('node_modules') ? 'install' : 'ci', '--include=dev', '--no-audit', '--no-fund'],
    { stdio: 'inherit' });
  }

  const { createServer } = await import('vite');
  const server = await createServer({
    root: client,
    mode: 'desktop',
    server: { host: '127.0.0.1', port: 5173, strictPort: false },
  });
  try {
    await server.listen();
    // Never open a different project's server if port 5173 is occupied.
    const { port } = server.httpServer.address();
    console.log(`[desktop] Frontend ready at http://127.0.0.1:${port}/assistant`);
    const child = spawn(electron, ['.'], {
      cwd: desktop,
      env: { ...process.env, CAREERCOPILOT_DEV_PORT: String(port) },
      stdio: 'inherit',
    });
    const stop = () => child.kill();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      const [code] = await once(child, 'exit');
      process.exitCode = code ?? 1;
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  } finally {
    await server.close();
  }
}

launch().catch(error => {
  console.error('[desktop] Could not start CareerCopilot:', error.message);
  console.error('From desktop, run npm install and npm --prefix ../client install, then npm run electron.');
  process.exitCode = 1;
});
