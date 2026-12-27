import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
let [mode, ...args] = process.argv.slice(2);
if (mode === 'smoke') {
  if (!args.length) {
    const result = spawnSync(process.execPath, ['--test', 'tests/*.test.mjs'], {
      cwd: root, windowsHide: true, stdio: 'inherit',
    });
    if (result.error) throw result.error;
    process.exit(result.status ?? 1);
  }
  // 保留 1.0.1 的显式游戏名入口，只有指定目标时才联网。
  await import('./build-electron.mjs');
  mode = 'live';
}
if (!['live', 'ui'].includes(mode)) throw new Error('请指定 ui 或 live');
const { default: electron } = await import('electron');
const entry = mode === 'ui' ? 'tests/ui.cjs' : 'dist-electron/smoke.js';
const profile = mkdtempSync(path.join(tmpdir(), 'fling-vault-test-'));
const env = { ...process.env, VAULT_TEST_PROFILE: profile, APPDATA: profile, LOCALAPPDATA: profile };
delete env.ELECTRON_RUN_AS_NODE;
delete env.VITE_DEV_SERVER_URL;
try {
  const child = spawn(electron, [entry, '--user-data-dir=' + profile, ...args], {
    cwd: root, windowsHide: true, stdio: 'inherit', env,
    timeout: mode === 'ui' ? 90_000 : 600_000,
  });
  process.exitCode = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => resolve(code ?? 1));
  });
} finally {
  if (path.dirname(profile) === path.resolve(tmpdir()) && /^fling-vault-test-[a-zA-Z0-9]+$/.test(path.basename(profile))) {
    rmSync(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
}
