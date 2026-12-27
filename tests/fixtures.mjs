import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import * as fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { post, pageData, detail, sampleFile } from './samples.mjs';

export { post, pageData, detail, sampleFile };

const require = createRequire(import.meta.url);
export const root = fileURLToPath(new URL('../', import.meta.url));

/** 复用项目编译器。每个用例独立加载模块，避免复用上次的库缓存、活动任务或详情。 */
function compile(contents) {
  const { outputFiles } = buildSync({
    stdin: { contents, resolveDir: root, loader: 'ts' },
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node20',
    external: ['electron'],
    write: false,
  });
  return new Function('module', 'exports', 'require', 'fetch', '__dirname', outputFiles[0].text);
}

const services = compile(`
  export * from './electron/services/library';
  export * from './electron/services/installer';
  export * from './electron/services/http';
  export * from './electron/services/site';
  export * from './electron/services/store';
  export * from './electron/services/launcher';
  export * from './electron/shared/constants';
  export * from './src/lib/format';
  export * from './src/lib/results';
  export * from './electron/services/hotkey';
`);

export function tempProfile() {
  return fs.mkdtempSync(path.join(tmpdir(), 'fling-vault-test-'));
}

export function cleanupProfile(dir) {
  if (path.dirname(dir) !== path.resolve(tmpdir()) || !/^fling-vault-test-[a-zA-Z0-9]+$/.test(path.basename(dir))) {
    throw new Error('拒绝清理非测试目录');
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
}

export function setup(t) {
  const dir = tempProfile();
  t.after(() => cleanupProfile(dir));
  const state = {
    dir,
    files: { ...fs },
    io: { ...fs.promises },
    posts: [post(1)],
    name: 'Game.v1.0.Plus.1',
    bytes: sampleFile(),
    requests: [],
    events: [],
    fetch: undefined,
    spawn: () => { throw new Error('离线测试禁止启动外部程序'); },
  };
  const fetch = async (url, init) => {
    const u = new URL(url);
    state.requests.push(u);
    if (state.fetch) {
      const result = await state.fetch(u, init);
      if (result !== undefined) return result;
    }
    if (u.searchParams.has('include')) {
      const ids = u.searchParams.get('include').split(',').map(Number);
      return Response.json(state.posts.filter(row => ids.includes(row.id)));
    }
    if (u.searchParams.has('page')) return pageData(state.posts);
    if (u.pathname.startsWith('/trainer/')) return new Response(detail(state.name));
    if (u.pathname.startsWith('/downloads/')) return new Response(state.bytes);
    throw new Error('未模拟的请求 ' + u.pathname);
  };
  state.load = () => {
    const mod = { exports: {} };
    services(mod, mod.exports, name => {
      if (name === 'electron') return { app: { getPath: key => key === 'downloads' ? path.join(dir, 'Downloads') : dir, isPackaged: true } };
      if (name === 'node:fs') return state.files;
      if (name === 'node:fs/promises') return state.io;
      if (name === 'node:child_process') return { spawn: (...args) => state.spawn(...args) };
      if (name === 'node:timers/promises') return { setTimeout: async (_ms, _value, opts) => opts?.signal?.throwIfAborted() };
      return require(name);
    }, fetch, root);
    return mod.exports;
  };
  state.api = state.load();
  state.install = (id = 1, cb) => state.api.installTrainer({ id, slug: 'game-' + id, title: 'Game ' + id }, e => {
    state.events.push(e.state);
    cb?.(e);
  });
  state.clean = () => {
    const names = fs.readdirSync(dir, { recursive: true });
    assert.deepEqual(names.filter(n => /\.(?:part|bak|tmp)$/.test(n)), []);
  };
  return state;
}

export function failOnce(state, method, predicate, code) {
  const files = method.endsWith('Sync') ? state.files : state.io;
  const original = files[method];
  files[method] = (...args) => {
    if (!predicate(...args)) return original(...args);
    files[method] = original;
    throw Object.assign(new Error(code), { code });
  };
}
