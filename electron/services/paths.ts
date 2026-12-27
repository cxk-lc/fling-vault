import { app } from 'electron';
import { accessSync, constants, lstatSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export function userDataDir(): string {
  return app.getPath('userData');
}

export function dataDir(): string {
  const dir = path.join(userDataDir(), 'data');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function defaultLibraryDir(): string {
  return path.join(app.getPath('downloads'), 'FLiNG Vault');
}

export function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function prepareDownloadDir(dir: string): string {
  if (!path.isAbsolute(dir)) throw new Error('请选择有效的下载目录');
  ensureDir(dir);
  accessSync(dir, constants.W_OK);
  return dir;
}

export function trainerDir(root: string, slug: string): string {
  if (!slug || /[\\/:*?"<>|]/.test(slug) || /[. ]$/.test(slug)) throw new Error('条目目录名无效');
  const dir = ensureDir(path.join(prepareDownloadDir(root), slug));
  if (lstatSync(dir).isSymbolicLink()) throw new Error('条目目录不能是链接');
  return dir;
}
