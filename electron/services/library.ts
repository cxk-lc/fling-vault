import { app } from 'electron';
import path from 'node:path';
import { existsSync, statSync } from 'node:fs';
import type { CatalogEntry, CheckResult, LibraryEntry, Settings, SyncResult } from '../shared/types';
import { DEFAULT_HOTKEY } from '../shared/constants';
import { isDownloading } from './downloadTasks';
import { deleteRegisteredFile } from './managedFiles';
import { JsonStore } from './store';
import { defaultLibraryDir, prepareDownloadDir } from './paths';
import { fetchCatalog, fetchPostsByIds } from './site';

interface LibraryFile {
  items: LibraryEntry[];
}

interface CatalogFile {
  entries: CatalogEntry[];
  updatedAt: number;
}

// 路径依赖 app.setName 和 app.ready，按需创建。读取设置不接触下载盘。
let settingsRef: JsonStore<Settings> | undefined;
let libraryRef: JsonStore<LibraryFile> | undefined;
let catalogRef: JsonStore<CatalogFile> | undefined;

const defaultSettings = (): Settings => ({
  downloadDir: defaultLibraryDir(),
  launchAsAdmin: true,
  closeToTray: true,
  hotkey: DEFAULT_HOTKEY,
  autoCheckUpdates: true,
});

const settingsStore = () =>
  (settingsRef ??= new JsonStore<Settings>('settings.json', defaultSettings(), (value) =>
    !Array.isArray(value) && Object.entries(defaultSettings()).every(([key, fallback]) =>
      !(key in value) || typeof value[key as keyof Settings] === typeof fallback)));

const libraryStore = () =>
  (libraryRef ??= new JsonStore<LibraryFile>('library.json', { items: [] }, (file) =>
    Array.isArray(file.items) && file.items.every(item => Number.isSafeInteger(item?.id) &&
      typeof item.filePath === 'string' && Array.isArray(item.tags) && Array.isArray(item.optionKeys))));

const catalogStore = () =>
  (catalogRef ??= new JsonStore<CatalogFile>('catalog.json', { entries: [], updatedAt: 0 },
    (file) => Array.isArray(file.entries) && Number.isFinite(file.updatedAt)));

export function getSettings(): Settings {
  const settings = { ...defaultSettings(), ...settingsStore().read() };
  if (!settings.hotkeyExplicit && settings.hotkey === 'Control+Alt+F') settings.hotkey = DEFAULT_HOTKEY;
  if (!settings.downloadDir || (!settings.downloadDirExplicit &&
      path.relative(path.join(app.getPath('userData'), 'library'), settings.downloadDir) === '')) {
    settings.downloadDir = defaultLibraryDir();
  }
  return settings;
}

export function setSettings(patch: Partial<Settings>): Settings {
  const current = getSettings();
  const next = { ...current, ...patch };
  if (next.hotkey !== current.hotkey) next.hotkeyExplicit = true;
  if (next.downloadDir !== current.downloadDir) {
    prepareDownloadDir(next.downloadDir);
    next.downloadDirExplicit = true;
  }
  return settingsStore().write(next);
}

export function getLibrary(): LibraryEntry[] {
  return libraryStore().read().items;
}

export function findEntry(id: number): LibraryEntry | undefined {
  return getLibrary().find((item) => item.id === id);
}

export function upsertEntry(entry: LibraryEntry): LibraryEntry {
  const file = libraryStore().read();
  const index = file.items.findIndex((item) => item.id === entry.id);
  if (index >= 0) file.items[index] = entry;
  else file.items.push(entry);
  libraryStore().write(file);
  return entry;
}

export function patchEntry(id: number, patch: Partial<LibraryEntry>): LibraryEntry | undefined {
  const file = libraryStore().read();
  const index = file.items.findIndex((item) => item.id === id);
  if (index < 0) return undefined;
  file.items[index] = { ...file.items[index], ...patch };
  libraryStore().write(file);
  return file.items[index];
}

export function removeEntry(id: number): boolean {
  if (isDownloading(id)) throw new Error('该修改器正在下载或安装，请稍后再删除');
  const file = libraryStore().read();
  const target = file.items.find((item) => item.id === id);
  if (!target) return false;
  deleteRegisteredFile(
    target,
    () => libraryStore().write({ items: file.items.filter((item) => item.id !== id) }),
    () => libraryStore().write(file),
  );
  return true;
}

export function getCatalog(): CatalogFile {
  return catalogStore().read();
}

export async function syncCatalog(onProgress?: (done: number, total: number) => void): Promise<SyncResult> {
  const result = await fetchCatalog(onProgress);
  const updatedAt = Date.now();
  // 目录与同步时间只在同一个文件内提交，保留上一份完整快照直到本次成功。
  catalogStore().write({ entries: result.entries, updatedAt });
  return { total: result.total, fetched: result.entries.length, updatedAt };
}

export async function checkUpdates(): Promise<CheckResult> {
  const requested = new Map(getLibrary().map((item) => [item.id, item.installationId]));
  const result = { checked: 0, updates: 0, unchecked: requested.size };
  if (!requested.size) return result;
  const remote = await fetchPostsByIds([...requested.keys()]);
  const byId = new Map(remote.map((entry) => [entry.id, entry]));
  const now = Date.now();
  // 网络返回后重读库，保留等待期间的收藏、删除或重装操作。
  const file = libraryStore().read();
  for (const item of file.items) {
    if (!requested.has(item.id) || requested.get(item.id) !== item.installationId) continue;
    const latest = byId.get(item.id);
    if (!latest) continue;
    result.checked++;
    result.unchecked--;
    const changed = latest.lastUpdated !== item.lastUpdated || latest.postModified !== item.postModified;
    // 1.0.1 可能已把远端帖子时间提前写入本地。保留它尚未安装的更新标记。
    const legacyPending = !item.installationId && item.updateAvailable;
    item.updateAvailable = changed || Boolean(legacyPending);
    item.updateCheckedAt = now;
    item.updateCandidate = item.updateAvailable ? latest : undefined;
    if (item.updateAvailable) result.updates++;
  }
  if (result.checked) libraryStore().write(file);
  return result;
}

export function appStats() {
  const items = getLibrary();
  const catalog = getCatalog();
  const diskUsage = items.reduce((sum, item) => {
    try {
      return sum + (existsSync(item.filePath) ? statSync(item.filePath).size : 0);
    } catch {
      return sum;
    }
  }, 0);
  return {
    installed: items.length,
    updates: items.filter((item) => item.updateAvailable).length,
    catalogTotal: catalog.entries.length,
    diskUsage,
    lastSyncAt: catalog.updatedAt,
  };
}

export function revealTarget(filePath: string): string {
  if (existsSync(filePath)) return filePath;
  const settings = getSettings();
  return existsSync(settings.downloadDir) ? settings.downloadDir : app.getPath('downloads');
}
