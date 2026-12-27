import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { failOnce, root, sampleFile, setup } from './fixtures.mjs';

test('系统下载目录遵循重定向，旧默认目录只切换新下载，自选位置保留', async t => {
  const s = setup(t);
  const legacy = path.join(s.dir, 'library');
  const expected = path.join(s.dir, 'Downloads', 'FLiNG Vault');
  assert.equal(s.api.getSettings().downloadDir, expected);
  assert.ok(!fs.existsSync(expected));
  fs.writeFileSync(path.join(s.dir, 'data', 'settings.json'), JSON.stringify({ downloadDir: legacy }));
  assert.equal(s.load().getSettings().downloadDir, expected);
  const entry = (await s.install()).entry;
  assert.equal(path.dirname(entry.filePath), path.join(expected, 'game-1'));
  s.api.setSettings({ downloadDir: legacy });
  assert.equal(s.load().getSettings().downloadDir, legacy);
  assert.equal(s.load().findEntry(1).filePath, entry.filePath);
});

test('CR-002 读取占用、解析失败和无效结构都不得产生可写空库', async t => {
  const s = setup(t);
  await s.install();
  const file = path.join(s.dir, 'data', 'library.json');
  const fresh = s.load();
  failOnce(s, 'readFileSync', p => p === file, 'EBUSY');
  assert.throws(() => fresh.getLibrary(), /EBUSY/);
  const original = fresh.findEntry(1);
  fresh.upsertEntry({ ...original, id: 2, fileName: 'demo.exe', filePath: path.join(s.dir, 'demo.exe') });
  assert.deepEqual(s.load().getLibrary().map(item => item.id), [1, 2]);
  for (const raw of ['{', 'null', '{"items":null}', '{"items":[{}]}']) {
    fs.writeFileSync(file, raw);
    const damaged = s.load();
    assert.throws(() => damaged.upsertEntry(original), /损坏|异常/);
    assert.equal(fs.readFileSync(file, 'utf8'), raw);
  }
});

test('CR-002 拒写或改名失败时缓存、原文件与重启后结果一致', async t => {
  const s = setup(t);
  const { entry } = await s.install();
  entry.tags.push('mutated');
  s.api.findEntry(1).tags.push('leak');
  assert.deepEqual(s.api.findEntry(1).tags, []);
  for (const method of ['writeFileSync', 'renameSync']) {
    failOnce(s, method, p => p.endsWith('.tmp'), 'EACCES');
    assert.throws(() => s.api.patchEntry(1, { favorite: true }), /EACCES/);
    assert.equal(s.api.findEntry(1).favorite, false);
    assert.equal(s.load().findEntry(1).favorite, false);
    s.clean();
  }
  const tags = ['动作'];
  s.api.patchEntry(1, { favorite: true, tags });
  tags.push('edited');
  assert.deepEqual(s.api.findEntry(1).tags, ['动作']);
  assert.deepEqual(s.load().findEntry(1), s.api.findEntry(1));
});

test('CR-007 读取设置不创建下载目录，旧盘离线时能保存其他设置和更换目录', async t => {
  const s = setup(t);
  const old = path.join(s.dir, 'old');
  const next = path.join(s.dir, '中文 路径');
  assert.ok(!fs.existsSync(s.api.getSettings().downloadDir));
  s.api.setSettings({ downloadDir: old });
  const { entry } = await s.install();
  const fresh = s.load();
  const calls = [];
  s.files.mkdirSync = (dir, ...args) => {
    if (dir === old) { calls.push(dir); throw new Error('ENODEV'); }
    return fs.mkdirSync(dir, ...args);
  };
  assert.equal(fresh.getSettings().downloadDir, old);
  assert.equal(fresh.setSettings({ autoCheckUpdates: false }).autoCheckUpdates, false);
  assert.equal(fresh.setSettings({ downloadDir: next }).downloadDir, next);
  assert.deepEqual(calls, []);
  assert.equal(fresh.findEntry(1).filePath, entry.filePath);
  assert.ok(fs.existsSync(entry.filePath));
  assert.throws(() => fresh.setSettings({ downloadDir: old }), /ENODEV/);
  assert.equal(s.load().getSettings().downloadDir, next);
});

test('CR-003 同卷暂存，改名或库提交失败后旧版可用且可重试', async t => {
  const s = setup(t);
  const { entry } = await s.install();
  s.api.patchEntry(1, { note: '保留', favorite: true, launchCount: 9, tags: ['RPG'] });
  s.bytes = sampleFile(2);
  for (const dest of [entry.filePath, path.join(s.dir, 'data', 'library.json')]) {
    failOnce(s, dest === entry.filePath ? 'rename' : 'renameSync', (from, to) => {
      if (to !== dest) return false;
      assert.equal(path.dirname(from), path.dirname(to));
      return true;
    }, 'EXDEV');
    await assert.rejects(s.install(), /EXDEV/);
    assert.deepEqual(fs.readFileSync(entry.filePath), sampleFile());
    assert.equal(s.load().findEntry(1).installationId, entry.installationId);
    s.clean();
  }
  const updated = (await s.install()).entry;
  assert.deepEqual(fs.readFileSync(updated.filePath), sampleFile(2));
  assert.deepEqual(updated.tags, ['RPG']);
  assert.equal(updated.launchCount, 9);
  assert.equal(updated.note, '保留');
  assert.equal(updated.favorite, true);
  assert.equal(updated.installedAt, entry.installedAt);
  s.clean();
});

test('CR-003 异名新版不覆盖陌生文件，库写入失败可恢复，新版提交后清理旧版', async t => {
  const s = setup(t);
  const { entry } = await s.install();
  s.name = 'New.v2.0';
  const dest = path.join(path.dirname(entry.filePath), s.name + '.exe');
  fs.writeFileSync(dest, 'keep');
  await assert.rejects(s.install(), /同名/);
  assert.equal(fs.readFileSync(dest, 'utf8'), 'keep');
  fs.unlinkSync(dest);
  failOnce(s, 'renameSync', (_from, to) => to.endsWith('library.json'), 'EACCES');
  await assert.rejects(s.install(), /EACCES/);
  assert.ok(!fs.existsSync(dest));
  assert.ok(fs.existsSync(entry.filePath));
  await s.install();
  assert.ok(!fs.existsSync(entry.filePath));
  assert.ok(fs.existsSync(dest));
  s.clean();
});

test('CR-004 文件占用、库保存或最终移除失败均不丢记录，成功删除保留同目录文件', async t => {
  const s = setup(t);
  const { entry } = await s.install();
  const memo = path.join(path.dirname(entry.filePath), 'memo.txt');
  fs.writeFileSync(memo, 'keep');
  for (const [method, predicate] of [
    ['renameSync', from => from === entry.filePath],
    ['renameSync', (_from, to) => to.endsWith('library.json')],
    ['unlinkSync', target => target.endsWith('.bak')],
  ]) {
    failOnce(s, method, predicate, 'EBUSY');
    assert.throws(() => s.api.removeEntry(1), /EBUSY/);
    assert.equal(s.api.getLibrary().length, 1);
    assert.equal(s.load().findEntry(1).filePath, entry.filePath);
    assert.ok(fs.existsSync(entry.filePath));
    s.clean();
  }
  assert.equal(s.api.removeEntry(1), true);
  assert.equal(s.api.removeEntry(1), false);
  assert.equal(fs.readFileSync(memo, 'utf8'), 'keep');
  assert.ok(!fs.existsSync(entry.filePath));
  assert.deepEqual(s.load().getLibrary(), []);
});

test('CR-004 已更换目录和文件已手动移走的条目也能安全移除', async t => {
  const s = setup(t);
  const { entry } = await s.install();
  s.api.setSettings({ downloadDir: path.join(s.dir, 'another') });
  fs.unlinkSync(entry.filePath);
  assert.equal(s.api.removeEntry(1), true);
  assert.ok(!fs.existsSync(path.dirname(entry.filePath)));
  assert.equal(s.load().getLibrary().length, 0);
});

test('CR-004 更新等待期间拒绝删除或重复安装，完成后释放同 ID 锁', async t => {
  const s = setup(t);
  await s.install();
  const pending = s.install();
  assert.throws(() => s.api.removeEntry(1), /正在下载/);
  await assert.rejects(s.install(), /正在下载/);
  await pending;
  assert.equal(s.api.removeEntry(1), true);
  assert.deepEqual(s.load().getLibrary(), []);
});

test('CR-003 真实自选目录写入和更新，暂存与目标同卷', async t => {
  const s = setup(t);
  const downloadDir = fs.mkdtempSync(path.join(root, 'out-test-volume-'));
  t.after(() => {
    assert.equal(path.dirname(downloadDir), path.resolve(root));
    assert.match(path.basename(downloadDir), /^out-test-volume-[A-Za-z0-9]+$/);
    assert.equal(fs.realpathSync.native(downloadDir), downloadDir);
    fs.rmSync(downloadDir, { recursive: true, force: true, maxRetries: 3 });
  });
  t.diagnostic(fs.statSync(s.dir).dev !== fs.statSync(downloadDir).dev ? '用户数据与下载目录位于不同卷' : '本次运行使用同一卷');
  s.api.setSettings({ downloadDir });
  let staged = 0;
  s.files.createWriteStream = (file, options) => {
    assert.equal(path.dirname(file), path.join(downloadDir, 'game-1'));
    staged++;
    return fs.createWriteStream(file, options);
  };
  await s.install();
  s.bytes = sampleFile(2);
  const { entry } = await s.install();
  assert.equal(staged, 2);
  assert.deepEqual(fs.readFileSync(entry.filePath), s.bytes);
  assert.equal(s.api.removeEntry(1), true);
  assert.deepEqual(fs.readdirSync(downloadDir), []);
});

test('CR-003/004 文件提交期间仍能保存备注，删除、取消、启动不会误触发', { timeout: 4000 }, async t => {
  const s = setup(t);
  await s.install();
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  s.io.rename = async (from, to) => {
    if (from.endsWith('.part')) {
      entered.resolve();
      await resume.promise;
    }
    return fs.promises.rename(from, to);
  };
  const pending = s.install();
  await entered.promise;
  try {
    assert.equal(s.api.cancelDownload(1), false);
    assert.throws(() => s.api.removeEntry(1), /正在下载或安装/);
    assert.match((await s.api.launchWithFallback(1)).message, /正在替换/);
    s.api.patchEntry(1, { note: '等待期间保存', favorite: true });
  } finally {
    resume.resolve();
  }
  const { entry } = await pending;
  assert.equal(entry.favorite, true);
  assert.equal(s.load().findEntry(1).note, '等待期间保存');
  s.clean();
});
