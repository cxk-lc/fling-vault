import './boot';
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  shell,
  Tray,
} from 'electron';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { IPC } from './shared/constants';
import type { AppInfo, CatalogEntry, ClientSettings, EntryChanges, LaunchResult, Settings } from './shared/types';
import {
  appStats,
  checkUpdates,
  getCatalog,
  getLibrary,
  getSettings,
  patchEntry,
  removeEntry,
  revealTarget,
  setSettings,
  syncCatalog,
} from './services/library';
import { cancelDownload, installTrainer } from './services/installer';
import { launchWithFallback } from './services/launcher';
import { PanelHotkey } from './services/hotkey';
import { fetchDetail } from './services/site';
import { log } from './services/logger';

app.setName('FLiNG Vault');

// 自定义协议：打包后必须走 app://，否则 file:// 下的 ES module 会被 CORS 拦截
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

const isDev = !app.isPackaged;
let mainWindow: BrowserWindow | null = null;
let panelWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
const hotkey = new PanelHotkey(globalShortcut, togglePanel);
const downloads = new Map<number, ReturnType<typeof installTrainer>>();

function rendererUrl(hash = ''): string {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) return `${devUrl}${hash}`;
  return `app://bundle/index.html${hash}`;
}

function registerAppProtocol(): void {
  protocol.handle('app', (request) => {
    try {
      const url = new URL(request.url);
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const file = path.join(app.getAppPath(), 'dist', relative || 'index.html');
      // pathToFileURL 处理中文/空格路径，net.fetch 能直接读 asar 内部文件
      return net.fetch(pathToFileURL(file).toString());
    } catch (error) {
      log('protocol', '解析失败', String(error));
      return new Response('Not found', { status: 404 });
    }
  });
}

// 打包后图标由 extraResources 复制到 resources/build/tray.png；
// 内联一份 32px PNG 作为兜底，避免任何情况下托盘出现空白占位。
const TRAY_FALLBACK_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAABzElEQVR4nO2Xv27TUBjFf9f3OnaaRMmAlBEWxMJQqRsrAwtiY+7aLjwC6nO0CxO8AwvPUIkt79AKURLHxP6qz39IGrWqndgEiRzpxlbyOfd895xjXxs5Q9ghvF1OviewXwGFq2OYREAqZMZ5LRGwgX7Ao8GdV6ipQ0AEjIUvlwGTa0tohXStxhQrdODg5HBG6BfXNUKAnMDFZci3SQcvFNL7Okxh1BWOX0aEHdWrYQlGgRD0JDtqt95Ke3r6O4UnXcE81vamBBKBRVoMgWhh/piyJOB7leWvT0Ch3SmRgS98fvuTfpAvtRJQWZSA/lZ+1zgBhRQTvX4aE3Rz7TOU8YsbTsFDsDrhaubjfHVsWx4ou1fz/VoYTr/26dhl3D6+mjIepEiSS9XaCngG5gl8+h5mk2cxBT4czRgPyQlU/S92DLfJRer2wML7F9EdCfT+oIY0bccwFeg54fzNDWY1Bep+JdCmCUuo7lczwxBBiq41FXW6V9R7Gpr8UavDFkPPSxNuAlen+MfcEE0NkctlaGI77aoUZd2l8O55zLNRkhmw50t23JaFqfVe4K9tSHTjsSVcneIkXm7JStP9VQLWbOG2f/VO6O0J8L9LcAverJIhgPCr4QAAAABJRU5ErkJggg==';

function trayImage(): Electron.NativeImage {
  // Windows 托盘按 DPI 取 16/32px 两种位图：用多表示（addRepresentation）拼一个 nativeImage，
  // 100% 缩放取 1x，200% 取 2x，避免单张图被拉伸发虚。
  const dirs = [
    path.join(process.resourcesPath ?? '', 'build'),
    path.join(app.getAppPath(), 'build'),
  ];
  for (const dir of dirs) {
    const small = path.join(dir, 'tray-16.png');
    const large = path.join(dir, 'tray.png');
    if (!existsSync(small) || !existsSync(large)) continue;
    try {
      const image = nativeImage.createEmpty();
      image.addRepresentation({ scaleFactor: 1, buffer: readFileSync(small) });
      image.addRepresentation({ scaleFactor: 2, buffer: readFileSync(large) });
      if (!image.isEmpty()) {
        log('tray', '图标已加载', { dir, size: image.getSize() });
        return image;
      }
    } catch (error) {
      log('tray', '图标加载失败', String(error));
    }
  }
  log('tray', '图标资源缺失，使用内置图标');
  return nativeImage.createFromDataURL(TRAY_FALLBACK_PNG);
}

/** 安装根目录：便携版取 PORTABLE_EXECUTABLE_DIR，安装版取 exe 所在目录。 */
function resolveAppInfo(): AppInfo {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  const installDir = portableDir ?? (app.isPackaged ? path.dirname(app.getPath('exe')) : app.getAppPath());
  return {
    name: app.getName(),
    version: app.getVersion(),
    packaged: app.isPackaged,
    portable: Boolean(portableDir),
    installDir,
    installFolder: path.basename(installDir) || installDir,
    dataDir: app.getPath('userData'),
  };
}

function openMainWindow(): void {
  if (quitting || !app.isReady()) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1340,
    height: 880,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#1E2021',
    show: false,
    title: 'FLiNG Vault',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#17191A',
      symbolColor: '#B4B6B7',
      height: 40,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const win = mainWindow;
  // 只有从未显示过的主窗需要启动兜底。手动收起后不再强制显示。
  let shown = false;
  const revealInitially = () => {
    if (!shown && !win.isDestroyed() && !quitting) win.show();
  };
  const timer = setTimeout(revealInitially, 4000);
  win.once('show', () => {
    shown = true;
    clearTimeout(timer);
  });
  win.webContents.on('did-fail-load', (_event, code, desc, url) => {
    log('window', 'did-fail-load', code, desc, url);
    revealInitially();
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    log('window', 'render-process-gone', details.reason);
  });
  win.once('ready-to-show', revealInitially);
  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    try {
      if (getSettings().closeToTray) {
        win.hide();
        return;
      }
    } catch (error) {
      log('window', 'settings-unavailable', String(error));
    }
    app.quit();
  });
  win.on('closed', () => {
    clearTimeout(timer);
    if (mainWindow === win) mainWindow = null;
  });
  win.loadURL(rendererUrl()).catch(error => log('window', 'load-failed', String(error)));

  if (isDev) {
    mainWindow.webContents.on('before-input-event', (_event, input) => {
      if (input.key === 'F12' && input.type === 'keyDown') {
        mainWindow?.webContents.toggleDevTools();
      }
    });
  }
}

function createPanelWindow(): void {
  panelWindow = new BrowserWindow({
    width: 780,
    height: 560,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    show: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  panelWindow.loadURL(rendererUrl('#/quick'));
  panelWindow.on('blur', () => panelWindow?.hide());
  panelWindow.on('closed', () => {
    panelWindow = null;
  });
}

function showPanel(reset = false): void {
  if (!panelWindow) createPanelWindow();
  if (!panelWindow) return;
  panelWindow.center();
  panelWindow.show();
  panelWindow.focus();
  if (reset) panelWindow.webContents.send(IPC.eventQuickToggle);
}

function togglePanel(): void {
  if (panelWindow?.isVisible()) panelWindow.hide();
  else showPanel(true);
}

function send(channel: string, payload?: unknown): void {
  const windows = channel === IPC.eventLibrary ? [mainWindow, panelWindow] : [mainWindow];
  for (const win of windows) {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      try {
        win.webContents.send(channel, payload);
      } catch (error) {
        log('ipc', 'send-failed', channel, String(error));
      }
    }
  }
}

function publishLibrary(): void {
  const snapshot = getLibrary();
  send(IPC.eventLibrary, snapshot);
  refreshTrayMenu(snapshot);
}

async function launch(id: number): Promise<LaunchResult> {
  const result = await launchWithFallback(id);
  if (result.ok) publishLibrary();
  return result;
}

function refreshTrayMenu(snapshot?: ReturnType<typeof getLibrary>): void {
  if (!tray || tray.isDestroyed()) return;
  let recent: ReturnType<typeof getLibrary> = [];
  try {
    recent = (snapshot ?? getLibrary()).slice()
      .sort((a, b) => (b.lastLaunchedAt ?? 0) - (a.lastLaunchedAt ?? 0))
      .slice(0, 4);
  } catch (error) {
    log('tray', 'library-unavailable', String(error));
  }
  const accelerator = hotkey.active?.replace(/Control/gi, 'Ctrl') ?? '热键未启用';
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开 FLiNG Vault', click: openMainWindow },
    { label: `快捷启动面板  ${accelerator}`, click: togglePanel },
    { type: 'separator' },
    ...recent.map((item) => ({
      label: `启动 · ${item.title}`,
      click: async () => {
        const result = await launch(item.id);
        if (!result.ok || result.warning) {
          await dialog.showMessageBox({
            type: result.ok || result.code === 'CANCELED' ? 'info' : 'error',
            title: 'FLiNG Vault',
            message: result.ok ? result.warning! : result.message,
          });
        }
      },
    })),
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ]));
}

function buildTray(): void {
  tray = new Tray(trayImage());
  tray.setToolTip('FLiNG Vault — 风灵月影修改器库');
  tray.on('double-click', openMainWindow);
  refreshTrayMenu();
}

function clientSettings(): ClientSettings {
  return { ...getSettings(), activeHotkey: hotkey.active };
}

function registerIpc(): void {
  ipcMain.handle(IPC.catalogList, () => getCatalog());

  ipcMain.handle(IPC.catalogSync, async () => {
    return syncCatalog((done, total) => send(IPC.eventSync, { done, total }));
  });

  ipcMain.handle(IPC.catalogDetail, async (_event, entry: CatalogEntry) => {
    const detail = await fetchDetail(entry.siteUrl, entry.id);
    return detail;
  });

  ipcMain.handle(IPC.libraryList, () => getLibrary());

  ipcMain.handle(IPC.downloadStart, async (_event, entry: CatalogEntry) => {
    if (quitting) throw new Error('应用正在退出');
    if (downloads.has(entry.id)) throw new Error('该修改器正在下载中');
    let canceled = false;
    const task = installTrainer(entry, (progress) => {
      if (progress.state === 'canceled') canceled = true;
      send(IPC.eventDownload, progress);
    });
    downloads.set(entry.id, task);
    try {
      const result = await task;
      publishLibrary();
      return result.entry;
    } catch (error) {
      if (canceled) return null;
      throw error;
    } finally {
      downloads.delete(entry.id);
    }
  });

  ipcMain.handle(IPC.downloadCancel, (_event, id: number) => cancelDownload(id));
  ipcMain.handle(IPC.trainerLaunch, (_event, id: number) => launch(id));

  ipcMain.handle(IPC.appInfo, () => resolveAppInfo());

  ipcMain.handle(IPC.trainerRemove, (_event, id: number) => {
    const ok = removeEntry(id);
    if (ok) publishLibrary();
    return ok;
  });

  ipcMain.handle(IPC.trainerPatch, (_event, id: number, patch: Record<string, unknown>) => {
    // 渲染层只能编辑用户字段，不能改变文件归属或版本基线。
    const changes: EntryChanges = {};
    if (typeof patch.favorite === 'boolean') changes.favorite = patch.favorite;
    if (typeof patch.note === 'string') changes.note = patch.note;
    if (Array.isArray(patch.tags) && patch.tags.every(tag => typeof tag === 'string')) changes.tags = patch.tags;
    if (!Object.keys(changes).length) throw new Error('没有可保存的修改');
    const result = patchEntry(id, changes);
    if (!result) throw new Error('该条目已被移除');
    publishLibrary();
    return result;
  });

  ipcMain.handle(IPC.updatesCheck, async () => {
    const result = await checkUpdates();
    if (result.checked) publishLibrary();
    return result;
  });

  ipcMain.handle(IPC.stats, () => appStats());

  ipcMain.handle(IPC.settingsGet, clientSettings);

  ipcMain.handle(IPC.settingsSet, (_event, patch: Partial<Settings>) => {
    const { downloadDir, launchAsAdmin, closeToTray, autoCheckUpdates, hotkey: next } = { ...getSettings(), ...patch };
    hotkey.change(next, value => setSettings({ downloadDir, launchAsAdmin, closeToTray, autoCheckUpdates, hotkey: value }));
    refreshTrayMenu();
    return clientSettings();
  });

  ipcMain.handle(IPC.panelShow, () => showPanel());
  ipcMain.handle(IPC.panelToggle, () => togglePanel());
  ipcMain.handle(IPC.panelHide, () => panelWindow?.hide());

  ipcMain.handle(IPC.shellReveal, (_event, target: string) => {
    const resolved = revealTarget(target);
    shell.showItemInFolder(resolved);
  });

  ipcMain.handle(IPC.shellOpenSite, (_event, url: string) => shell.openExternal(url));

  ipcMain.handle(IPC.pickFolder, async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    return result.canceled ? null : result.filePaths[0];
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', openMainWindow);

  app.whenReady().then(() => {
    log('app', 'ready', { packaged: app.isPackaged, appPath: app.getAppPath() });
    registerAppProtocol();
    Menu.setApplicationMenu(null);
    registerIpc();
    try {
      hotkey.change(getSettings().hotkey, () => undefined);
    } catch (error) {
      log('hotkey', 'startup-failed', String(error));
    }
    createMainWindow();
    createPanelWindow();
    buildTray();
    app.on('activate', openMainWindow);
  });

  app.on('before-quit', event => {
    const alreadyQuitting = quitting;
    quitting = true;
    if (!downloads.size) return;
    event.preventDefault();
    if (alreadyQuitting) return;
    for (const id of downloads.keys()) cancelDownload(id);
    void Promise.allSettled([...downloads.values()]).then(() => app.quit());
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
