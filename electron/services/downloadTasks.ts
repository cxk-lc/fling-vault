/** 安装与删除共用同一份按条目划分的任务表。提交开始后不再接受取消。 */
const tasks = new Map<number, AbortController | 'committing'>();

export function beginDownload(id: number): AbortSignal {
  if (tasks.has(id)) throw new Error('该修改器正在下载中');
  const controller = new AbortController();
  tasks.set(id, controller);
  return controller.signal;
}

export function cancelDownload(id: number): boolean {
  const task = tasks.get(id);
  if (!task || task === 'committing' || task.signal.aborted) return false;
  task.abort();
  return true;
}

export function commitDownload(id: number): void {
  const task = tasks.get(id);
  if (!task || task === 'committing') throw new Error('下载任务已结束');
  task.signal.throwIfAborted();
  tasks.set(id, 'committing');
}

export function isDownloading(id: number): boolean {
  return tasks.has(id);
}

export function isCommitting(id: number): boolean {
  return tasks.get(id) === 'committing';
}

export function finishDownload(id: number): void {
  tasks.delete(id);
}
