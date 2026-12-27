// 使用真实 Electron 主进程、IPC、preload 和两个隐藏渲染器。替换站点、进程和 OS 桌面副作用。
const electron = require('electron');
const { app, BrowserWindow } = electron;
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const assert = require('node:assert/strict');

const profile = process.env.VAULT_TEST_PROFILE;
assert.ok(profile && path.dirname(profile) === path.resolve(tmpdir()) &&
  /^fling-vault-test-[a-zA-Z0-9]+$/.test(path.basename(profile)) && process.env.APPDATA === profile);
app.setPath('userData', profile);
app.setPath('downloads', profile);
app.disableHardwareAcceleration();
const packaged = process.argv.includes('--packaged');
const project = path.resolve(__dirname, '..');
const resources = path.join(project, 'release', 'win-unpacked', 'resources');
const root = packaged ? path.join(resources, 'app.asar') : project;
const samples = import('./samples.mjs');
const windows = [];
const keys = new Map();
const errors = [];
const dialogs = [];
let menu;
let quitRequests = 0;
let tray;
let holdTransfer = false;
let missing = false;
let badDetails = true;
let launchResult = 'RUNNING:42:demo';
let launches = 0;
let delayPanelRead = false;
let releasePanelRead;
let releaseDetail;

function makeWindow(options) {
  const win = new BrowserWindow({
    ...options, show: false, webPreferences: { ...options.webPreferences, backgroundThrottling: false },
  });
  windows.push(win);
  // 保持窗口隐藏，不抢焦点。生命周期回调仍由应用和 Electron 派发。
  let shown = false;
  win.show = () => { shown = true; win.emit('show'); };
  win.isVisible = () => shown;
  win.hide = () => { shown = false; win.emit('hide'); };
  win.focus = () => {};
  win.webContents.on('render-process-gone', (_e, detail) => errors.push(detail.reason));
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) errors.push(message);
  });
  return win;
}

const desktop = {
  app: new Proxy(app, {
    get(target, key) {
      if (key === 'getAppPath') return () => root;
      if (key === 'isPackaged') return packaged;
      if (key === 'requestSingleInstanceLock') return () => true;
      if (key === 'quit') return () => { quitRequests++; app.emit('before-quit', { preventDefault() {} }); };
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }),
  BrowserWindow: makeWindow, nativeImage: electron.nativeImage, net: electron.net,
  protocol: electron.protocol,
  ipcMain: {
    handle(channel, handler) {
      electron.ipcMain.handle(channel, (event, ...args) => {
        const result = handler(event, ...args);
        if (delayPanelRead && channel === 'library:list' && event.sender === windows[1].webContents) {
          delayPanelRead = false;
          return new Promise(resolve => { releasePanelRead = () => resolve(result); });
        }
        return result;
      });
    },
  },
  Menu: { setApplicationMenu() {}, buildFromTemplate: rows => rows },
  Tray: class extends EventEmitter {
    constructor() { super(); tray = this; }
    isDestroyed() { return false; }
    setToolTip() {}
    setContextMenu(rows) { menu = rows; }
  },
  dialog: { showMessageBox: async opts => dialogs.push(opts) },
  globalShortcut: {
    register(key, callback) {
      if (key === 'Control+Alt+X' || keys.has(key)) return false;
      keys.set(key, callback);
      return true;
    },
    unregister: key => keys.delete(key),
    unregisterAll: () => keys.clear(),
  },
};

async function offline(url, { signal }) {
  const { post, detail, pageData, sampleFile } = await samples;
  const u = new URL(url);
  const posts = [post(1), post(2), post(3)];
  if (u.searchParams.has('page')) return pageData(posts);
  if (u.searchParams.has('include')) {
    const ids = u.searchParams.get('include').split(',').map(Number);
    return Response.json(missing ? [] : posts.filter(item => ids.includes(item.id)));
  }
  if (u.pathname.startsWith('/trainer/')) {
    if (u.pathname.endsWith('game-3/')) {
      return new Promise(resolve => {
        releaseDetail = () => resolve(new Response(detail('Delayed.v3.0').replace('Demo option', 'Only C')));
      });
    }
    const second = u.pathname.endsWith('game-2/');
    if (second && badDetails) throw new Error('offline');
    const version = second ? 'Second.v2.0' : 'First.v1.0';
    return new Response(detail(version).replace('Demo option', second ? 'Only B' : 'Only A'));
  }
  if (u.pathname.startsWith('/downloads/')) {
    if (holdTransfer) {
      return new Promise((_resolve, reject) => {
        signal.throwIfAborted();
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    return new Response(sampleFile());
  }
  throw new Error('未模拟的 URL');
}

function mockRequire(name) {
  if (name === 'electron') return desktop;
  if (name === 'node:timers/promises') return { setTimeout: () => Promise.resolve() };
  if (name === 'node:child_process') return {
    spawn() {
      launches++;
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      setImmediate(() => { child.stdout.emit('data', Buffer.from(launchResult)); child.emit('close', 0); });
      return child;
    },
  };
  return require(name);
}

const built = path.join(root, 'dist-electron');
const mainCode = readFileSync(path.join(built, 'main.js'), 'utf8');
const testProcess = packaged ? Object.create(process, { resourcesPath: { value: resources } }) : process;
new Function('require', '__dirname', 'fetch', 'process', mainCode)(mockRequire, built, offline, testProcess);

async function waitFor(check, description, timeout = 6000) {
  const until = Date.now() + timeout;
  do {
    if (await check()) return;
    await delay(40);
  } while (Date.now() < until);
  throw new Error('等待超时 · ' + description);
}

function client(win) {
  const run = expression => win.webContents.executeJavaScript(expression);
  const find = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
  const text = selector => run(find(selector) + '?.innerText ?? ""');
  const click = selector => run(find(selector) + '.click()');
  const has = (selector, expected) => waitFor(async () => (await text(selector)).includes(expected), selector + ' / ' + expected);
  const button = label => run(`[...document.querySelectorAll("button")].find(el => el.innerText.trim() === ${JSON.stringify(label)}).click()`);
  return { run, click, button, text, has };
}

async function runTests() {
  electron.session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] },
    (_details, callback) => callback({ cancel: true }));
  await waitFor(() => windows.length === 2 && menu, '两个窗口与菜单');
  const [main, panel] = windows;
  const ui = client(main);
  const quick = client(panel);
  await ui.has('.grid', 'Game 2');
  await quick.has('.quick__empty', '本地库为空');
  assert.equal((await ui.run('window.vault.system.info()')).dataDir, profile);
  assert.equal((await ui.run('window.vault.system.info()')).packaged, packaged);
  assert.equal(await ui.run('typeof window.require'), 'undefined');
  console.log('PASS 初始化、自动同步、真实 IPC 与空库');

  await ui.click('.card:nth-child(1)');
  await ui.has('.drawer', 'Only A');
  await ui.click('.card:nth-child(2)');
  await ui.has('.drawer', '详情加载失败');
  assert.doesNotMatch(await ui.text('.drawer'), /First|Only A/);
  badDetails = false;
  await ui.click('.drawer .inline-problem button');
  await ui.has('.drawer', 'Only B');
  assert.doesNotMatch(await ui.text('.drawer'), /First|Only A/);
  console.log('PASS CR-016 切换详情、离线失败和重试');
  await ui.click('.card:nth-child(3)');
  await waitFor(() => releaseDetail, '慢速详情请求');
  assert.doesNotMatch(await ui.text('.drawer'), /Second|Only B/);
  await ui.click('.card:nth-child(2)');
  await ui.has('.drawer', 'Only B');
  releaseDetail();
  await delay(120);
  assert.doesNotMatch(await ui.text('.drawer'), /Delayed|Only C/);
  console.log('PASS CR-016 迟到的旧详情不会污染当前条目');

  holdTransfer = true;
  await ui.click('.drawer__actions .btn--primary');
  await ui.has('.drawer', '取消下载');
  await ui.click('.drawer__actions button');
  await ui.has('.drawer', '下载并安装');
  await ui.has('.toast', '已取消下载');
  assert.equal(await ui.run('document.querySelectorAll(".card__progress").length'), 0);
  // 先发起一次面板补读，把空库响应留到安装提交之后再送到。
  delayPanelRead = true;
  keys.get('Control+Shift+F')();
  await waitFor(() => releasePanelRead, '面板补读已挂起');
  keys.get('Control+Shift+F')();
  holdTransfer = false;
  await ui.click('.drawer__actions .btn--primary');
  await ui.has('.drawer', '启动修改器');
  await quick.has('.quick__list', 'Game 2');
  releasePanelRead();
  await delay(150);
  assert.match(await quick.text('.quick__list'), /Game 2/);
  console.log('PASS CR-012 延迟的旧快照不会覆盖安装后的新库');
  assert.ok(menu.find(row => row.label === '启动 · Game 2'));
  console.log('PASS CR-008 取消后原地重试、CR-012 主窗与面板和托盘入库');

  missing = true;
  await ui.button('检查更新');
  await ui.has('.toast', '1 项未核验');
  assert.doesNotMatch(await ui.text('.toast'), /均为最新|本地库为空/);
  missing = false;
  await ui.button('检查更新');
  await ui.has('.toast', '均为最新');
  console.log('PASS CR-011 未核验与全部最新分开提示');
  await ui.click('.drawer__close');
  await ui.click('.card:nth-child(1)');
  await ui.has('.drawer', '下载并安装');
  await ui.click('.drawer__actions .btn--primary');
  await quick.has('.quick__list', 'Game 1');
  await ui.click('button[title="收藏"]');
  await quick.has('.quick__item:first-child', 'Game 1');
  await ui.click('button[title="取消收藏"]');
  await ui.click('.drawer__actions .btn--primary');
  await ui.has('.toast', '已启动 Game 1');
  assert.equal(menu.find(row => row.label?.startsWith('启动 ·')).label, '启动 · Game 1');
  assert.equal(launches, 1);
  console.log('PASS CR-012 收藏、最近启动排序、主窗口启动');

  keys.get('Control+Shift+F')();
  const enter = () => quick.run('document.querySelector(".quick__input").dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,key:"Enter"}))');
  launchResult = 'ERROR:-2147023673:1223:canceled';
  await enter();
  await quick.has('[role=alert]', '已取消管理员授权');
  assert.equal(panel.isVisible(), true);
  assert.equal(launches, 2);
  launchResult = 'EXITED:21:7:';
  await menu.find(row => row.label === '启动 · Game 2').click();
  assert.match(dialogs.at(-1).message, /0x00000007/);
  launchResult = 'RUNNING:22:demo';
  await menu.find(row => row.label === '启动 · Game 2').click();
  await quick.has('.quick__item:first-child', 'Game 2');
  assert.equal(menu.find(row => row.label?.startsWith('启动 ·')).label, '启动 · Game 2');
  console.log('PASS CR-014 面板显示拒绝授权、托盘显示退出码、托盘启动后刷新');

  await ui.click('button[title="删除本地文件"]');
  await ui.has('.drawer', '确认');
  await ui.click('button[title="删除本地文件"]');
  await ui.has('.toast', '已删除 Game 1');
  await waitFor(async () => !(await quick.text('.quick__list')).includes('Game 1'), '移除面板旧项');
  assert.ok(!menu.some(row => row.label === '启动 · Game 1'));
  console.log('PASS CR-004/012 删除后主窗、面板和菜单一致');

  await ui.click('.drawer__close');
  await ui.button('设置');
  await ui.has('.modal', '快捷启动热键');
  await ui.has('.titlebar__quick', 'Ctrl+Shift+F');
  assert.ok(menu.some(row => row.label?.includes('Ctrl+Shift+F')));
  const sizes = await ui.run(`['.card__title','.rail__item','.btn','.field__label','.card__meta','.content__title','.modal__title']
    .map(selector => parseFloat(getComputedStyle(document.querySelector(selector)).fontSize))`);
  assert.deepEqual(sizes, [16, 15, 15, 15, 13, 18, 18]);
  console.log('PASS 默认热键与主窗、设置页字号');
  const key = '.hotkey-recorder';
  const record = async (code, value) => {
    await ui.run('document.querySelector(".hotkey-recorder").focus()');
    await ui.run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
      key: '${value}', code: '${code}', ctrlKey: true, altKey: true, bubbles: true, cancelable: true
    }))`);
  };
  assert.equal(await ui.run('document.querySelector(".modal input[readonly]").value'), path.join(profile, 'FLiNG Vault'));
  await record('Escape', 'Escape');
  await ui.has(key, 'F');
  await record('KeyX', 'x');
  await ui.has(key, 'X');
  await ui.click('.modal__foot .btn--primary');
  await ui.has('.modal [role=alert]', '占用');
  assert.deepEqual([...keys.keys()], ['Control+Shift+F']);
  await record('KeyK', 'k');
  await ui.has(key, 'K');
  await ui.click('.modal__foot .btn--primary');
  await ui.has('.titlebar__quick', 'Ctrl+Alt+K');
  assert.deepEqual([...keys.keys()], ['Control+Alt+K']);
  assert.ok(menu.some(row => row.label?.includes('Ctrl+Alt+K')));
  console.log('PASS CR-015 保存冲突保留设置窗口与旧键，成功后控件和托盘使用实际热键');

  await waitFor(() => main.isVisible(), '主窗已显示');
  main.close();
  await waitFor(() => !main.isVisible(), '收起主窗口');
  await delay(4200);
  assert.equal(main.isVisible(), false);
  app.emit('second-instance');
  assert.equal(main.isVisible(), true);
  main.close();
  await waitFor(() => !main.isVisible(), '再次收起');
  tray.emit('double-click');
  assert.equal(main.isVisible(), true);
  await ui.run('window.vault.settings.set({closeToTray:false})');
  main.close();
  await waitFor(() => quitRequests === 1, '关闭整个应用');
  assert.deepEqual(errors, []);
  console.log('PASS CR-013 关闭到托盘、第二实例与双击恢复、禁用后退出');
}

app.whenReady().then(runTests).then(() => app.exit(0), async error => {
  console.error(error);
  for (const win of windows) {
    if (!win.isDestroyed()) console.error((await client(win).text('body')).slice(-450));
  }
  console.error(errors);
  app.exit(1);
});
