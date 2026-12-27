import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setup, failOnce } from './fixtures.mjs';

test('默认与旧版默认热键切换到 Ctrl+Shift+F，保留自选组合', t => {
  const s = setup(t);
  const key = 'Control+Shift+F';
  assert.equal(s.api.getSettings().hotkey, key);
  const file = new s.api.JsonStore('settings.json', {});
  file.write({ hotkey: 'Control+Alt+F' });
  assert.equal(s.load().getSettings().hotkey, key);
  file.write({ hotkey: 'Alt+Shift+P' });
  assert.equal(s.load().getSettings().hotkey, 'Alt+Shift+P');
  s.api.setSettings({ hotkey: 'Control+Alt+F' });
  assert.equal(s.load().getSettings().hotkey, 'Control+Alt+F');
});

test('CR-014 启动回退至多一次，取消、秒退与文件缺失不增加计数', async t => {
  const s = setup(t);
  await s.install();
  s.api.setSettings({ launchAsAdmin: false });
  const calls = [];
  let response = 'RUNNING:10:ok';
  s.spawn = filename => {
    calls.push(filename);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    setImmediate(() => {
      if (filename !== 'powershell.exe') child.emit('error', Object.assign(new Error('740'), {code:'EACCES'}));
      else {
        child.stdout.emit('data', Buffer.from(response));
        child.emit('close', 0);
      }
    });
    return child;
  };
  const run = () => s.api.launchWithFallback(1);
  const first = await run();
  assert.ok(first.ok && first.fallback && first.elevated);
  assert.equal(calls.length, 2);
  response = 'ERROR:-2147023673:1223:cancel';
  assert.equal((await run()).code, 'CANCELED');
  assert.equal(calls.length, 4);
  response = 'EXITED:20:5:';
  assert.match((await run()).message, /0x00000005/);
  assert.equal(calls.length, 6);
  assert.equal(s.api.findEntry(1).launchCount, 1);
  response = 'RUNNING:30:ok';
  failOnce(s, 'renameSync', (_a, b) => b.endsWith('library.json'), 'ENOSPC');
  const result = await run();
  assert.ok(result.ok && result.warning);
  assert.equal(calls.length, 8);
  assert.equal((await s.api.launchWithFallback(2)).code, 'ERROR');
  assert.equal(calls.length, 8);
});

test('CR-015 空白、占用、格式错误、注册和写盘失败均不丢失旧键', t => {
  const s = setup(t);
  const active = new Set();
  let calls = 0;
  const key = new s.api.PanelHotkey({
    register(combo) {
      calls++;
      if (combo === 'bad') throw new Error('invalid');
      if (combo === 'Control+Alt+X') return false;
      active.add(combo);
      return true;
    },
    unregister: combo => active.delete(combo),
  }, () => {});
  const change = value => key.change(value, hotkey => s.api.setSettings({ hotkey }));
  const current = 'Control+Shift+F';
  change(current);
  change(' Control + Shift + F ');
  assert.equal(calls, 1);
  for (const input of [' ', 'A++B', 'bad', 'Control+Alt+X']) {
    assert.throws(() => change(input));
    assert.equal(key.active, current);
    assert.deepEqual([...active], [current]);
  }
  failOnce(s, 'renameSync', () => true, 'EACCES');
  assert.throws(() => change('Control+Alt+J'), /EACCES/);
  assert.deepEqual([...active], [current]);
  assert.equal(s.load().getSettings().hotkey, current);
  change(' Control + Alt + D ');
  assert.deepEqual([...active], ['Control+Alt+D']);
  assert.equal(key.active, s.load().getSettings().hotkey);
});

test('CR-018 三种排序均以相关度优先，同分按用户选择，空查询恢复默认', t => {
  const { api } = setup(t);
  const rows = [
    ['Alpha A Beta', '2026.11.01', 4],
    ['Alpha Beta Y', '2026.2.04', 2],
    ['Alpha Beta Z', '2026.10.04', 1],
    ['Alpha Blue', '2026.12.02', 3],
  ].map(([title, lastUpdated, installedAt], id) =>
    ({ entry: { id, title, lastUpdated, keywords: title }, installed: { installedAt } }));
  const ids = (sort, q = 'alpha beta') => api.rankResults(rows, q, sort).map(r => r.entry.id);
  assert.deepEqual(ids('updated'), [2, 1, 0]);
  assert.deepEqual(ids('name'), [1, 2, 0]);
  assert.deepEqual(ids('installed'), [1, 2, 0]);
  assert.deepEqual(ids('name', ''), [0, 1, 2, 3]);
  assert.deepEqual(ids('updated', ' '), [3, 0, 2, 1]);
  assert.deepEqual(ids('installed', ''), [0, 3, 1, 2]);
});
