import type { DownloadProgress } from '@shared/types';

export const canCancel = (progress: DownloadProgress): boolean =>
  progress.state === 'preparing' || progress.state === 'downloading';

export const isActive = (progress: DownloadProgress): boolean =>
  canCancel(progress) || progress.state === 'installing';
