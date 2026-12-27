import { useCallback, useEffect, useState } from 'react';
import type { AppInfo, CatalogEntry, CheckResult, ClientSettings, DownloadProgress, EntryChanges, Settings } from '@shared/types';
import { api } from '../lib/api';
import { isActive } from '../lib/download';
import { useLibrary } from './useLibrary';

export type ToastKind = 'info' | 'success' | 'error';
export interface ToastState {
  id: number;
  kind: ToastKind;
  text: string;
}

export function useVault() {
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [catalogAt, setCatalogAt] = useState(0);
  const { library, refreshLibrary } = useLibrary();
  const [settings, setSettings] = useState<ClientSettings | null>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [downloads, setDownloads] = useState<Record<number, DownloadProgress>>({});
  const [booting, setBooting] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{ done: number; total: number } | null>(null);
  const [checking, setChecking] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [loadProblem, setLoadProblem] = useState('');

  const notify = useCallback((text: string, kind: ToastKind = 'info') => {
    setToast({ id: Date.now(), kind, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3400);
    return () => clearTimeout(timer);
  }, [toast]);

  const refreshAll = useCallback(async () => {
    setBooting(true);
    const [cat, lib, cfg, info] = await Promise.allSettled([
      api().catalog.list(),
      refreshLibrary(),
      api().settings.get(),
      api().system.info(),
    ]);
    if (cat.status === 'fulfilled') {
      setCatalog(cat.value.entries);
      setCatalogAt(cat.value.updatedAt);
    }
    if (cfg.status === 'fulfilled') setSettings(cfg.value);
    if (info.status === 'fulfilled') setAppInfo(info.value);
    const failure = [cat, lib, cfg, info].find(item => item.status === 'rejected');
    setLoadProblem(failure?.status === 'rejected' ? String(failure.reason?.message ?? failure.reason) : '');
    setBooting(false);
  }, [refreshLibrary]);

  useEffect(() => {
    void refreshAll();
    const offDownload = api().on.download((progress) => {
      setDownloads((prev) => {
        const next = { ...prev };
        if (isActive(progress)) next[progress.id] = progress;
        else delete next[progress.id];
        return next;
      });
    });
    const offSync = api().on.sync((state) => setSyncProgress(state));

    return () => {
      offDownload();
      offSync();
    };
  }, [refreshAll]);

  const sync = useCallback(async () => {
    setSyncing(true);
    setSyncProgress({ done: 0, total: 1 });
    try {
      const result = await api().catalog.sync();
      const cat = await api().catalog.list();
      setCatalog(cat.entries);
      setCatalogAt(cat.updatedAt);
      notify(`目录已更新：${result.fetched} 个修改器`, 'success');
    } catch (error) {
      notify(`同步失败：${String((error as Error)?.message ?? error)}`, 'error');
    } finally {
      setSyncing(false);
      setSyncProgress(null);
    }
  }, [notify]);

  const install = useCallback(
    async (entry: CatalogEntry) => {
      try {
        const installed = await api().download.start(entry);
        if (installed) notify(`${entry.title} 已加入本地库`, 'success');
        else notify('已取消下载', 'info');
      } catch (error) {
        notify(`安装失败：${(error as Error).message}`, 'error');
      }
    },
    [notify],
  );

  const cancel = useCallback(async (id: number) => {
    try {
      if (!await api().download.cancel(id)) notify('下载已结束或正在提交，无法取消');
    } catch (error) {
      notify(`取消失败：${(error as Error).message}`, 'error');
    }
  }, [notify]);

  const launch = useCallback(
    async (id: number, title: string) => {
      try {
        const result = await api().trainer.launch(id);
        if (!result.ok) {
          if (result.code === 'CANCELED') {
            notify('已取消管理员授权，修改器未启动', 'info');
          } else {
            notify(`启动失败：${result.message}`, 'error');
          }
          return;
        }
        const mode = result.fallback ? '已提权（需要管理员权限）' : result.elevated ? '管理员模式' : '普通模式';
        notify(result.warning ?? `已启动 ${title} · ${mode}`, result.warning ? 'info' : 'success');
      } catch (error) {
        notify(`启动失败：${String((error as Error)?.message ?? error)}`, 'error');
      }
    },
    [notify],
  );

  const remove = useCallback(
    async (id: number, title: string) => {
      try {
        const removed = await api().library.remove(id);
        if (removed) notify(`已删除 ${title}`, 'success');
        else notify('该条目已不存在');
      } catch (error) {
        notify(`删除失败：${String((error as Error)?.message ?? error)}`, 'error');
      }
    },
    [notify],
  );

  const patch = useCallback(
    async (id: number, changes: EntryChanges) => {
      try {
        await api().library.patch(id, changes);
      } catch (error) {
        notify(`修改未保存：${(error as Error).message}`, 'error');
      }
    },
    [notify],
  );

  const checkUpdates = useCallback(async (): Promise<CheckResult | null> => {
    setChecking(true);
    try {
      const result = await api().trainer.checkUpdates();
      if (result.unchecked > 0) {
        notify(`已核验 ${result.checked} 项，其中 ${result.updates} 项可更新，另有 ${result.unchecked} 项未核验`, 'info');
      } else if (result.checked === 0) notify('本地库为空，先下载一个修改器吧', 'info');
      else if (result.updates === 0) notify(`已检查 ${result.checked} 个修改器，均为最新`, 'success');
      else notify(`发现 ${result.updates} 个可更新修改器`, 'info');
      return result;
    } catch (error) {
      notify(`检查更新失败：${String((error as Error)?.message ?? error)}`, 'error');
      return null;
    } finally {
      setChecking(false);
    }
  }, [notify]);

  const saveSettings = useCallback(
    async (changes: Partial<Settings>) => {
      const next = await api().settings.set(changes);
      setSettings(next);
      notify('设置已保存', 'success');
      return next;
    },
    [notify],
  );

  return {
    catalog,
    catalogAt,
    library,
    settings,
    appInfo,
    downloads,
    booting,
    loadProblem,
    syncing,
    syncProgress,
    checking,
    toast,
    setToast,
    notify,
    sync,
    install,
    cancel,
    launch,
    remove,
    patch,
    checkUpdates,
    saveSettings,
    refreshLibrary,
    refreshAll,
  };
}
