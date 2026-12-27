import { randomUUID } from 'node:crypto';
import { open, rm } from 'node:fs/promises';
import path from 'node:path';
import type { CatalogEntry, DownloadProgress, LibraryEntry } from '../shared/types';
import { beginDownload, commitDownload, finishDownload } from './downloadTasks';
import { downloadToFile } from './http';
import { fetchDetail, fetchPostsByIds, guessVersion, invalidateDetail } from './site';
import { findEntry, getSettings, upsertEntry } from './library';
import { commitInstallation } from './managedFiles';
import { trainerDir } from './paths';

export { cancelDownload, isDownloading } from './downloadTasks';

function sanitizeFileName(name: string): string {
  const base = name.replace(/\.exe$/i, '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120).trim();
  if (!base) throw new Error('详情页未提供有效文件名');
  return `${base}.exe`;
}

/** 只排除空文件、错误页面和损坏的 PE 头，不能据此证明文件来源。 */
export async function validateExecutable(filePath: string): Promise<void> {
  const file = await open(filePath, 'r');
  try {
    const header = Buffer.alloc(64);
    const invalid = new Error('下载文件不是有效的 Windows 程序，未替换原有文件');
    if ((await file.read(header, 0, 64, 0)).bytesRead !== 64 || header.readUInt16LE(0) !== 0x5a4d) throw invalid;
    const offset = header.readUInt32LE(0x3c);
    if (offset < 64 || (await file.read(header, 0, 26, offset)).bytesRead !== 26 ||
        header.readUInt32LE(0) !== 0x4550 || ![0x10b, 0x20b].includes(header.readUInt16LE(24))) {
      throw invalid;
    }
    const sections = header.readUInt16LE(6);
    const optionalSize = header.readUInt16LE(20);
    if (!sections || optionalSize < 2 || offset + 24 + optionalSize + sections * 40 > (await file.stat()).size) {
      throw invalid;
    }
  } finally {
    await file.close();
  }
}

export interface InstallResult {
  entry: LibraryEntry;
}

export async function installTrainer(
  catalogEntry: CatalogEntry,
  emit: (progress: DownloadProgress) => void,
): Promise<InstallResult> {
  const { id, slug, title } = catalogEntry;
  const signal = beginDownload(id);
  const base: DownloadProgress = {
    id, slug, title, received: 0, total: 0, percent: 0, speed: 0, state: 'preparing',
  };
  let part: string | undefined;
  try {
    emit(base);
    const { downloadDir } = getSettings();
    // 目录可能长期离线。提交前使用本次请求的元数据，不能从抽屉快照推断已装版本。
    const latest = (await fetchPostsByIds([id], signal)).find((item) => item.id === id);
    signal.throwIfAborted();
    if (!latest) throw new Error('官网未返回该条目的最新信息，请稍后重试');
    invalidateDetail(id);
    const detail = await fetchDetail(latest.siteUrl, id, signal);
    signal.throwIfAborted();
    const info = detail.info;
    if (!info) throw new Error('未在详情页找到下载链接，站点结构可能已变更');

    const dir = trainerDir(downloadDir, latest.slug);
    const fileName = sanitizeFileName(info.fileName);
    const filePath = path.join(dir, fileName);
    const installationId = randomUUID();
    const partPath = path.join(dir, `.${installationId}.part`);

    let lastTick = Date.now();
    let lastBytes = 0;
    emit({ ...base, state: 'downloading', total: info.fileSizeBytes });
    const { bytes } = await downloadToFile({
      url: info.token,
      targetPath: partPath,
      referer: latest.siteUrl,
      signal,
      onProgress: (received, total) => {
        const now = Date.now();
        if (lastBytes && now - lastTick < 240 && received !== total) return;
        const speed = ((received - lastBytes) * 1000) / Math.max(1, now - lastTick);
        lastTick = now;
        lastBytes = received;
        emit({
          ...base, state: 'downloading', received, total: total || info.fileSizeBytes,
          percent: total > 0 ? Math.min(99, (received / total) * 100) : 0, speed,
        });
      },
    });
    part = partPath;
    signal.throwIfAborted();
    await validateExecutable(part);
    commitDownload(id);
    emit({ ...base, state: 'installing', received: bytes, total: bytes, percent: 100 });

    const entry = await commitInstallation(part, filePath, findEntry(id), () => {
      // 重读最新的备注和收藏，避免安装提交期间的用户编辑被旧快照覆盖。
      const previous = findEntry(id);
      return upsertEntry({
        id,
        installationId,
        slug: latest.slug,
        title: latest.title,
        siteUrl: latest.siteUrl,
        cover: latest.cover,
        coverThumb: latest.coverThumb,
        optionCount: latest.optionCount,
        gameVersion: latest.gameVersion,
        lastUpdated: latest.lastUpdated,
        postModified: latest.postModified,
        version: guessVersion(info.fileName),
        fileName,
        filePath,
        fileSize: bytes,
        remoteFileDate: info.fileDate,
        remoteFileSize: info.fileSizeBytes,
        installedAt: previous?.installedAt ?? Date.now(),
        lastLaunchedAt: previous?.lastLaunchedAt,
        launchCount: previous?.launchCount ?? 0,
        favorite: previous?.favorite ?? false,
        tags: previous?.tags ?? [],
        note: previous?.note,
        updateAvailable: false,
        updateCheckedAt: Date.now(),
        optionKeys: detail.options,
      });
    });
    part = undefined;
    emit({ ...base, state: 'done', received: bytes, total: bytes, percent: 100 });
    return { entry };
  } catch (error) {
    if (part) {
      await rm(part, { force: true }).catch((cause) => console.warn('[install] 清理临时文件失败', cause));
    }
    const canceled = signal.aborted;
    emit({
      ...base,
      state: canceled ? 'canceled' : 'error',
      message: canceled ? '已取消' : (error as Error)?.message ?? '未知错误',
    });
    throw error;
  } finally {
    finishDownload(id);
  }
}
