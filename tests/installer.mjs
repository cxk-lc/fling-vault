/**
 * 仅手工执行 npm run test:installer。用独立产品名、GUID、HKCU 项及临时目录
 * 构建微型 NSIS 包。旧包只写哨兵，不执行历史版本的危险清理脚本。
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import builder from 'electron-builder';
import installerFiles from '../scripts/installer-files.cjs';
import { cleanupProfile, root, tempProfile } from './fixtures.mjs';

assert.equal(process.platform, 'win32');
const guid = randomUUID();
const name = 'vault-regression-' + guid;
const reg = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\' + guid;
const dir = tempProfile();
const oldRoot = path.join(dir, 'old path', name);
const newRoot = path.join(dir, 'new path', name);
const data = path.join(process.env.APPDATA, name);
const cache = path.join(process.env.LOCALAPPDATA, name);
const updater = cache + '-updater';
const registryContains = (key) => {
  const result = spawnSync('reg.exe', ['query', key, '/reg:64'], { windowsHide: true });
  assert.ok(result.status === 0 || result.status === 1);
  return result.status === 0;
};
const active = () => registryContains(reg);
const saved = path.join(data, 'data', 'library.json');
const trainer = path.join(data, 'library', 'game-1', 'demo.exe');
const outside = path.join(dir, 'external', 'demo.exe');
const sentinel = path.join(dir, 'legacy-ran.txt');
const exe = name + '.exe';
const uninstaller = 'Uninstall ' + exe;
const write = (file, content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
const read = file => fs.readFileSync(file, 'utf8');
const exists = file => fs.existsSync(file);
const checkLibrary = () => {
  assert.equal(read(saved), '{"items":[{"tags":["动作"],"note":"保留","favorite":true}]}');
  assert.equal(read(trainer), 'original file');
  assert.equal(read(outside), 'outside');
  assert.equal(read(path.join(cache, 'cache.txt')), 'intact');
  assert.equal(read(path.join(data, 'data', 'settings.json')), '{"closeToTray":true}');
  assert.ok(!exists(sentinel), '运行了旧版卸载器');
};

async function buildFixture(legacy) {
  const version = legacy ? '1.0.1' : '1.0.3';
  const projectDir = path.join(dir, version);
  const packaged = path.join(projectDir, 'payload');
  const include = path.join(projectDir, 'build', 'installer.nsh');
  write(path.join(projectDir, 'package.json'), JSON.stringify({ name, version, description: name, author: 'Fixture' }));
  write(path.join(packaged, exe), version); // 无可运行的业务代码
  write(path.join(packaged, 'resources', 'app.asar'), 'fixture');
  installerFiles({ appOutDir: packaged, packager: { projectDir } });
  write(include, legacy ? [
    '!macro customUnInstall',
    '  FileOpen $9 "' + sentinel + '" w',
    '  FileWrite $9 "legacy"',
    '  FileClose $9',
    '!macroend',
  ].join('\n') : read(path.join(root, 'build', 'installer.nsh')));
  const out = path.join(projectDir, 'out');
  await builder.build({
    targets: builder.Platform.WINDOWS.createTarget('nsis', builder.Arch.x64),
    projectDir,
    prepackaged: packaged,
    publish: 'never',
    config: {
      productName: name,
      appId: 'test.' + name,
      electronVersion: '33.4.11',
      directories: { output: out },
      win: { artifactName: 'vault-fixture.exe', signAndEditExecutable: false },
      nsis: {
        guid, oneClick: false, perMachine: false, createDesktopShortcut: false, createStartMenuShortcut: false,
        allowToChangeInstallationDirectory: true, deleteAppDataOnUninstall: !legacy,
        include, runAfterFinish: false, differentialPackage: false,
      },
    },
  });
  return path.join(out, 'vault-fixture.exe');
}

function run(program, dest) {
  const target = path.resolve(program);
  assert.ok(target.startsWith(path.resolve(dir) + path.sep));
  if (dest) assert.ok([oldRoot, newRoot].includes(dest));
  const args = ['/S', '/currentuser', ...(dest ? ['/D=' + dest] : [])];
  execFileSync(target, args, { cwd: dir, windowsHide: true, timeout: 45000 });
}

async function uninstall() {
  const file = [newRoot, oldRoot].map(folder => path.join(folder, uninstaller)).find(exists);
  if (!file) return;
  run(file);
  for (let i = 0; i < 50 && (active() || exists(file)); i++) await sleep(200);
}

assert.ok(!active() && !registryContains('HKCU\\Software\\' + guid));
for (const folder of [data, cache, updater]) assert.ok(!exists(folder));
try {
  const previous = await buildFixture(true);
  const current = await buildFixture(false);
  run(previous, oldRoot);
  assert.ok(active());
  assert.equal(read(path.join(oldRoot, exe)), '1.0.1');
  write(saved, '{"items":[{"tags":["动作"],"note":"保留","favorite":true}]}');
  write(path.join(data, 'data', 'settings.json'), '{"closeToTray":true}');
  write(trainer, 'original file');
  write(outside, 'outside');
  write(path.join(cache, 'cache.txt'), 'intact');
  const note = path.join(oldRoot, '我的资料', 'memo.txt');
  write(note, 'keep');
  // 路径不完整时必须停下，不能调用旧卸载程序。
  fs.renameSync(path.join(oldRoot, 'resources', 'app.asar'), path.join(oldRoot, 'temporary-asar'));
  assert.throws(() => run(current, oldRoot), error => error.status === 2);
  checkLibrary();
  assert.equal(read(path.join(oldRoot, exe)), '1.0.1');
  fs.renameSync(path.join(oldRoot, 'temporary-asar'), path.join(oldRoot, 'resources', 'app.asar'));
  console.log('PASS CR-001 安装目录异常时中止，旧程序及数据未变');
  run(current, oldRoot);
  checkLibrary();
  assert.equal(read(note), 'keep');
  assert.equal(read(path.join(oldRoot, exe)), '1.0.3');
  console.log('PASS CR-001 同路径覆盖，未调用旧卸载器');
  await sleep(15_000);
  checkLibrary();
  assert.equal(read(path.join(oldRoot, exe)), '1.0.3');
  console.log('PASS CR-001 延迟清理窗口结束后保留新程序及全部资料');
  run(current, newRoot);
  checkLibrary();
  assert.equal(read(path.join(newRoot, exe)), '1.0.3');
  assert.ok(!exists(path.join(oldRoot, exe)));
  assert.equal(read(note), 'keep');
  console.log('PASS CR-001 改路径覆盖');
  await uninstall();
  assert.ok(!active() && !exists(data) && !exists(cache) && !exists(newRoot));
  assert.equal(read(outside), 'outside');
  console.log('PASS CR-001/009 主动卸载只清默认库，外置文件仍在');
} finally {
  if (active()) await uninstall();
  if (active() || registryContains('HKCU\\Software\\' + guid)) {
    throw new Error('临时安装未卸载，保留测试目录便于恢复 ' + dir);
  }
  for (const folder of [data, cache, updater]) {
    if (exists(folder)) {
      const safe = path.resolve(folder);
      assert.ok([process.env.APPDATA, process.env.LOCALAPPDATA].map(x => path.resolve(x)).includes(path.dirname(safe)));
      assert.ok([name, name + '-updater'].includes(path.basename(safe)));
      assert.equal(fs.realpathSync.native(safe), safe);
      fs.rmSync(safe, { force: true, recursive: true, maxRetries: 4 });
    }
  }
  cleanupProfile(dir);
}
