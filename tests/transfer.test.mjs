import test from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
import { setup, pageData, post, sampleFile } from './fixtures.mjs';

test('CR-017 附件链接兼容新旧属性顺序，拒绝站外地址并绑定同一行的日期与体积', t => {
  const { api } = setup(t);
  const wrong = '<tr><a href="https://example.invalid/downloads/a" title="Outside" class="attachment-link"></a><td class="attachment-size">7 MB</td></tr>';
  assert.equal(api.parseDownloadInfo(wrong), null);
  for (const tag of [
    '<a href="https://flingtrainer.com/downloads/demo" title="Demo" class="attachment-link">',
    '<a class="attachment-link" href="https://flingtrainer.com/downloads/demo" target="_self" title="Demo">',
    "<a class='link attachment-link' title='Demo' href='/downloads/demo'>",
  ]) {
    const row = '<tr>' + tag + '</a><td class="attachment-date">2026-10-29</td><td class="attachment-size">964 KB</td></tr>';
    const data = api.parseDownloadInfo(wrong + row);
    assert.equal(data.fileName, 'Demo');
    assert.equal(data.fileDate, '2026-10-29');
    assert.equal(data.fileSizeBytes, 964 * 1024);
  }
});

test('CR-003 HTTP 200 空文件、HTML、损坏的 PE 或长度不匹配均不入库', async t => {
  const s = setup(t);
  const { entry } = await s.install();
  const malformed = sampleFile();
  malformed.writeUInt32LE(500, 60);
  for (const data of ['', '<html>temporarily unavailable</html>', 'MZ', malformed,
    new Response(sampleFile(), { headers: { 'content-type': 'text/html' } }),
    new Response(sampleFile(), { headers: { 'content-length': '1234' } })]) {
    s.fetch = u => u.pathname.startsWith('/downloads/') ? (data instanceof Response ? data : new Response(data)) : undefined;
    await assert.rejects(s.install(), /无效|有效|长度|为空/);
    assert.equal(s.events.at(-1), 'error');
    assert.equal(s.api.findEntry(1).installationId, entry.installationId);
    assert.deepEqual(fs.readFileSync(entry.filePath), sampleFile());
    s.clean();
  }
});

test('CR-005 仅帖子时间变化、仅日期变化和两者同变，重复检查不推进基线', async t => {
  for (const latest of [post(1, 2, 1), post(1, 1, 2), post(1, 2, 2)]) {
    const s = setup(t);
    await s.api.syncCatalog();
    const stale = s.api.getCatalog().entries[0];
    await s.install();
    s.posts = [latest];
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(await s.api.checkUpdates(), { checked: 1, updates: 1, unchecked: 0 });
      const entry = s.load().findEntry(1);
      assert.equal(entry.postModified, 'r1');
      assert.equal(entry.lastUpdated, '2026.01.01');
      assert.equal(entry.updateCandidate.postModified, latest.modified);
    }
    s.bytes = 'error';
    await assert.rejects(s.install());
    assert.equal(s.api.findEntry(1).updateAvailable, true);
    s.bytes = sampleFile(2);
    await s.api.installTrainer(stale, () => {});
    assert.equal((await s.api.checkUpdates()).updates, 0);
    assert.equal(s.load().findEntry(1).postModified, latest.modified);
    assert.equal(s.api.findEntry(1).updateCandidate, undefined);
  }
});

test('CR-006 背压中报磁盘满，流销毁、任务失败且能立即重试', { timeout: 3000 }, async t => {
  const s = setup(t);
  let output;
  s.files.createWriteStream = p => {
    fs.writeFileSync(p, 'partial');
    output = new Writable({ highWaterMark: 1, write(_data, _enc, cb) {
      setImmediate(() => cb(new Error('ENOSPC')));
    } });
    queueMicrotask(() => output.emit('open', 1));
    return output;
  };
  await assert.rejects(s.install(), /ENOSPC/);
  assert.ok(output.destroyed);
  assert.ok(!s.api.isDownloading(1));
  assert.equal(s.events.at(-1), 'error');
  s.clean();
  s.files.createWriteStream = fs.createWriteStream;
  await s.install();
  s.clean();
});

test('CR-006 打开冲突不删既有文件，断流时清理本次暂存', { timeout: 3000 }, async t => {
  const s = setup(t);
  const targetPath = path.join(s.dir, 'existing');
  fs.writeFileSync(targetPath, 'sentinel');
  await assert.rejects(s.api.downloadToFile({ targetPath, url: 'https://flingtrainer.com/downloads/demo' }), /EEXIST/);
  assert.equal(fs.readFileSync(targetPath, 'utf8'), 'sentinel');
  s.fetch = u => {
    if (u.pathname.startsWith('/downloads/')) return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(sampleFile());
        setImmediate(() => controller.error(new Error('offline')));
      },
    }));
  };
  await assert.rejects(s.install(), /offline/);
  assert.equal(s.events.at(-1), 'error');
  s.clean();
});

test('CR-008 从准备、详情、首个数据块到最后一块都能取消，提交后取消返回 false', { timeout: 5000 }, async t => {
  for (const at of ['preparing', 'detail', 'first', 'last']) {
    const s = setup(t);
    let canceled;
    s.fetch = (u, { signal }) => {
      if (at === 'detail' && u.pathname.startsWith('/trainer/')) {
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          canceled = s.api.cancelDownload(1);
        });
      }
      if (at === 'first' && u.pathname.startsWith('/downloads/')) {
        return new Response(new ReadableStream({ start(controller) { controller.enqueue(sampleFile()); } }));
      }
    };
    await assert.rejects(s.install(1, e => {
      if ((at === 'preparing' && e.state === at) || (['first', 'last'].includes(at) && e.received > 0)) {
        canceled = s.api.cancelDownload(1);
      }
    }), { name: 'AbortError' });
    assert.equal(canceled, true);
    assert.equal(s.events.at(-1), 'canceled');
    if (at === 'detail' || at === 'preparing') assert.ok(!s.requests.some(u => u.pathname.startsWith('/downloads/')));
    assert.deepEqual(s.api.getLibrary(), []);
    assert.equal(s.api.isDownloading(1), false);
    s.clean();
    s.fetch = undefined;
    await s.install(1, e => {
      if (e.state === 'installing') assert.equal(s.api.cancelDownload(1), false);
    });
    assert.equal(s.events.at(-1), 'done');
    s.clean();
  }
});

test('CR-008 非用户中止不会误报为取消，更新被取消时原版仍有效', async t => {
  const s = setup(t);
  const { entry } = await s.install();
  s.posts = [post(1, 3)];
  await s.api.checkUpdates();
  s.fetch = u => {
    if (u.pathname.startsWith('/downloads/')) throw new DOMException('timeout', 'AbortError');
  };
  await assert.rejects(s.install(), /timeout/);
  assert.equal(s.events.at(-1), 'error');
  s.fetch = undefined;
  await assert.rejects(s.install(1, e => {
    if (e.state === 'downloading' && e.received) s.api.cancelDownload(1);
  }));
  assert.equal(s.events.at(-1), 'canceled');
  assert.equal(s.api.findEntry(1).updateAvailable, true);
  assert.equal(s.load().findEntry(1).installationId, entry.installationId);
  s.clean();
});

test('CR-010 缺页、首页失败、重复 ID 及分页头缺失保留 201 条目录和原时间', async t => {
  const s = setup(t);
  const rows = Array.from({ length: 201 }, (_v, i) => post(i + 1));
  let mode = 0;
  s.fetch = u => {
    const page = Number(u.searchParams.get('page'));
    if (page === mode) return new Response(null, { status: 503 });
    if (mode === 4 && page === 3) return pageData([post(1)], 201);
    if (mode === 5) return Response.json(rows.slice(0, 100));
    return pageData(rows.slice((page - 1) * 100, page * 100), 201);
  };
  await s.api.syncCatalog();
  const original = s.api.getCatalog();
  assert.equal(original.entries.length, 201);
  for (mode of [1, 2, 4, 5]) {
    s.requests.length = 0;
    await assert.rejects(s.api.syncCatalog());
    assert.deepEqual(s.load().getCatalog(), original);
    assert.deepEqual(s.api.getCatalog(), original);
    if (mode === 2) assert.equal(s.requests.length, 5);
  }
  mode = 0;
  rows[0] = post(1, 2);
  assert.equal((await s.api.syncCatalog()).fetched, 201);
  assert.equal(s.load().getCatalog().entries[0].postModified, 'r2');
});

test('CR-011 实际核验数量区分空库、部分缺失、全部缺失与历史标记', async t => {
  const s = setup(t);
  assert.deepEqual(await s.api.checkUpdates(), { checked: 0, updates: 0, unchecked: 0 });
  s.posts.push(post(2));
  await s.install(1);
  await s.install(2);
  s.posts = [post(1, 2)];
  assert.deepEqual(await s.api.checkUpdates(), { checked: 1, updates: 1, unchecked: 1 });
  s.posts = [];
  assert.deepEqual(await s.api.checkUpdates(), { checked: 0, updates: 0, unchecked: 2 });
  assert.equal(s.api.findEntry(1).updateAvailable, true);
  assert.equal(s.api.findEntry(2).updateCheckedAt !== undefined, true);
});

test('CR-005/011 旧请求不覆盖期间新增或重装的条目', async t => {
  const s = setup(t);
  await s.install();
  const old = Promise.withResolvers();
  s.fetch = () => old.promise;
  const pending = s.api.checkUpdates();
  s.fetch = undefined;
  s.posts = [post(1, 2), post(2)];
  await s.install(1);
  await s.install(2);
  old.resolve(Response.json([post(1)]));
  assert.deepEqual(await pending, { checked: 0, updates: 0, unchecked: 1 });
  assert.equal(s.api.findEntry(1).updateAvailable, false);
  assert.equal(s.api.findEntry(1).postModified, 'r2');
  assert.equal(s.api.getLibrary().length, 2);
});

test('CR-006/008 挂起传输到达下载超时上限时报错并释放文件', { timeout: 4000 }, async t => {
  const s = setup(t);
  const timeout = new AbortController();
  const original = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', ms => ms === 120000 ? timeout.signal : original(ms));
  s.fetch = u => {
    if (u.pathname.startsWith('/downloads/')) {
      return new Response(new ReadableStream({ start(controller) { controller.enqueue(sampleFile()); } }));
    }
  };
  await assert.rejects(s.install(1, e => {
    if (e.state === 'downloading' && e.received) timeout.abort(new DOMException('timeout', 'TimeoutError'));
  }), /下载超时/);
  assert.equal(s.events.at(-1), 'error');
  assert.equal(s.api.isDownloading(1), false);
  assert.equal(s.api.getLibrary().length, 0);
  s.clean();
});
