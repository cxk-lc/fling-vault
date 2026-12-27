/**
 * 可选的联网冒烟，仅使用临时库。检查站点契约与安装结果，不运行下载程序。
 * npm run smoke:live -- "Phantom Blade Zero"
 */
import { app } from 'electron';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { checkUpdates, getCatalog, getLibrary, removeEntry, syncCatalog } from './services/library';
import { installTrainer, validateExecutable } from './services/installer';

const dir = process.env.VAULT_TEST_PROFILE;
if (!dir || path.dirname(dir) !== path.resolve(tmpdir()) || !/^fling-vault-test-[a-zA-Z0-9]+$/.test(path.basename(dir))) {
  throw new Error('请从 npm run smoke:live 启动隔离测试');
}
app.setPath('userData', dir);
app.setPath('downloads', dir);

async function main() {
  const target = process.argv.slice(2).filter(arg => !arg.startsWith('--')).join(' ').trim() || 'Phantom Blade Zero';
  assert.equal(getLibrary().length, 0, '测试库必须为空');
  const result = await syncCatalog();
  const { entries } = getCatalog();
  assert.ok(result.total > 0 && result.fetched === result.total && entries.length === result.total, '目录不完整');
  assert.equal(new Set(entries.map(item => item.id)).size, result.total, '目录 ID 重复');
  const item = entries.find(row => row.title.toLowerCase() === target.toLowerCase());
  assert.ok(item, `目录中找不到 ${target}`);
  const { entry } = await installTrainer(item, () => {});
  assert.ok(entry.fileSize > 0 && entry.fileSize === statSync(entry.filePath).size, '文件大小异常');
  await validateExecutable(entry.filePath);
  assert.ok(entry.version, '版本号为空');
  assert.ok(entry.optionCount > 0 && entry.optionKeys.length === entry.optionCount, '快捷键数量不匹配');
  assert.deepEqual(await checkUpdates(), { checked: 1, updates: 0, unchecked: 0 }, '刚安装的条目未通过更新检查');
  assert.equal(removeEntry(item.id), true, '未能移除测试条目');
  assert.equal(getLibrary().length, 0, '删除后不应残留记录');
  console.log('[smoke] 目录、文件、版本、快捷键、更新和删除通过', { total: result.total, options: entry.optionCount });
}

app.whenReady().then(main).then(() => app.exit(0), error => {
  console.error('[smoke] 失败', (error as Error).message);
  app.exit(1);
});
