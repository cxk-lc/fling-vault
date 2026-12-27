import { randomUUID } from 'node:crypto';
import { lstatSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { LibraryEntry } from '../shared/types';

function inspectRegisteredFile(entry: LibraryEntry): boolean {
  const { filePath, fileName, slug } = entry;
  const folder = path.dirname(filePath);
  if (!path.isAbsolute(filePath) || path.basename(filePath) !== fileName ||
      path.basename(folder) !== slug || !/\.exe$/i.test(fileName)) {
    throw new Error('文件路径与库记录不一致，已停止操作');
  }
  const parent = lstatSync(folder, { throwIfNoEntry: false });
  if (parent?.isSymbolicLink()) throw new Error('条目目录已被替换为链接');
  const file = lstatSync(filePath, { throwIfNoEntry: false });
  if (file && !file.isFile()) throw new Error('已登记的文件类型发生变化');
  return Boolean(file);
}

function backupName(file: string): string {
  return path.join(path.dirname(file), `.${randomUUID()}.bak`);
}

/** 临时文件与目标同卷。只替换当前条目拥有的文件，提交失败时还原原路径。 */
export async function commitInstallation(
  part: string,
  destination: string,
  previous: LibraryEntry | undefined,
  save: () => LibraryEntry,
): Promise<LibraryEntry> {
  const folder = path.dirname(destination);
  const old = previous && path.relative(folder, path.dirname(previous.filePath)) === '' ? previous : undefined;
  if (lstatSync(destination, { throwIfNoEntry: false }) &&
      (!old || path.relative(old.filePath, destination) !== '')) {
    throw new Error('目标位置已有同名文件，请先移动该文件或更换下载目录');
  }

  // 更换下载根目录不会擅自清理旧目录。
  const backup = old && inspectRegisteredFile(old) ? backupName(old.filePath) : undefined;
  if (backup && old) await rename(old.filePath, backup);
  let published = false;
  let saved: LibraryEntry;
  try {
    // 系统处理可执行文件时可能耗时。等候期间不阻塞主窗及其他下载。
    await rename(part, destination);
    published = true;
    saved = save();
  } catch (error) {
    try {
      if (published) await rename(destination, part);
      if (backup && old) await rename(backup, old.filePath);
    } catch (rollbackError) {
      throw new Error(`安装回滚失败，请检查 ${backup ?? destination}`, { cause: rollbackError });
    }
    throw error;
  }
  if (backup) {
    try {
      await unlink(backup);
    } catch (error) {
      // 索引和新版均已提交，保留无法清理的备份，不能把已提交的更新误报为失败。
      console.warn('[install] 未能清理旧文件备份', backup, error);
    }
  }
  return saved;
}

/** 仅操作登记文件，绝不递归删除用户目录。整个提交段不跨 await。 */
export function deleteRegisteredFile(entry: LibraryEntry, forget: () => void, restore: () => void): void {
  const { filePath } = entry;
  if (inspectRegisteredFile(entry)) {
    const backup = backupName(filePath);
    renameSync(filePath, backup);
    let forgotten = false;
    try {
      forget();
      forgotten = true;
      unlinkSync(backup);
    } catch (error) {
      try {
        renameSync(backup, filePath);
        if (forgotten) restore();
      } catch (rollbackError) {
        throw new Error(`删除回滚失败，请检查 ${filePath} 和 ${backup}`, { cause: rollbackError });
      }
      throw error;
    }
  } else {
    // 区分文件已移走和整个盘符离线。
    lstatSync(path.parse(filePath).root);
    forget();
  }

  try {
    rmdirSync(path.dirname(filePath));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTEMPTY') console.warn('[library] 保留条目目录', error);
  }
}
