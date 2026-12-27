import type {
  AppInfo,
  AppStats,
  CatalogEntry,
  CheckResult,
  ClientSettings,
  DownloadProgress,
  EntryChanges,
  LaunchResult,
  LibraryEntry,
  Settings,
} from '@shared/types';

export interface DetailPayload {
  info: {
    token: string;
    fileName: string;
    fileDate: string;
    fileSize: string;
    fileSizeBytes: number;
  } | null;
  options: { key: string; name: string }[];
}

export interface VaultApi {
  catalog: {
    list: () => Promise<{ entries: CatalogEntry[]; updatedAt: number }>;
    sync: () => Promise<{ total: number; fetched: number; updatedAt: number }>;
    detail: (entry: CatalogEntry) => Promise<DetailPayload>;
  };
  library: {
    list: () => Promise<LibraryEntry[]>;
    patch: (id: number, patch: EntryChanges) => Promise<LibraryEntry>;
    remove: (id: number) => Promise<boolean>;
  };
  download: {
    start: (entry: CatalogEntry) => Promise<LibraryEntry | null>;
    cancel: (id: number) => Promise<boolean>;
  };
  trainer: {
    launch: (id: number) => Promise<LaunchResult>;
    checkUpdates: () => Promise<CheckResult>;
  };
  settings: {
    get: () => Promise<ClientSettings>;
    set: (patch: Partial<Settings>) => Promise<ClientSettings>;
    pickFolder: () => Promise<string | null>;
  };
  system: {
    stats: () => Promise<AppStats>;
    info: () => Promise<AppInfo>;
    togglePanel: () => Promise<void>;
    showPanel: () => Promise<void>;
    hidePanel: () => Promise<void>;
    reveal: (target: string) => Promise<void>;
    openSite: (url: string) => Promise<void>;
  };
  on: {
    download: (handler: (progress: DownloadProgress) => void) => () => void;
    sync: (handler: (state: { done: number; total: number }) => void) => () => void;
    library: (handler: (items: LibraryEntry[]) => void) => () => void;
    quickToggle: (handler: () => void) => () => void;
  };
}

declare global {
  interface Window {
    vault: VaultApi;
  }
}

export const api = (): VaultApi => window.vault;
