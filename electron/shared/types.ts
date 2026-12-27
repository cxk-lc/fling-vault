/** 修改器条目（官网目录 + 本地状态的合并视图） */
export interface TrainerOption {
  key: string;
  name: string;
}

export interface CatalogEntry {
  id: number;
  slug: string;
  title: string;
  siteUrl: string;
  cover?: string;
  /** WordPress 生成的 300w 缩略图，用于卡片网格，避免每张拉 700KB 原图 */
  coverThumb?: string;
  optionCount: number;
  gameVersion: string;
  lastUpdated: string;
  postDate: string;
  postModified: string;
  keywords: string;
}

export interface LibraryEntry {
  id: number;
  slug: string;
  title: string;
  siteUrl: string;
  cover?: string;
  coverThumb?: string;
  optionCount: number;
  gameVersion: string;
  lastUpdated: string;
  postModified: string;
  /** 官网压缩包/文件名中的版本标识，如 "v1.0 Plus 36" */
  version: string;
  fileName: string;
  filePath: string;
  fileSize: number;
  remoteFileDate?: string;
  remoteFileSize?: number;
  downloadToken?: string;
  installedAt: number;
  lastLaunchedAt?: number;
  launchCount: number;
  favorite: boolean;
  tags: string[];
  note?: string;
  updateAvailable?: boolean;
  /** 远端候选仅供展示，已装时间字段只在安装成功时推进。 */
  updateCandidate?: CatalogEntry;
  /** 同一 ID 重装后不能被旧的检查请求覆盖。 */
  installationId?: string;
  updateCheckedAt?: number;
  optionKeys: TrainerOption[];
}

export interface Settings {
  downloadDir: string;
  downloadDirExplicit?: boolean;
  launchAsAdmin: boolean;
  closeToTray: boolean;
  hotkey: string;
  hotkeyExplicit?: boolean;
  autoCheckUpdates: boolean;
}

/** activeHotkey 是当前会话的注册结果，不写入 settings.json。 */
export interface ClientSettings extends Settings {
  activeHotkey: string | null;
}

export type EntryChanges = Partial<Pick<LibraryEntry, 'favorite' | 'tags' | 'note'>>;

export interface DownloadProgress {
  id: number;
  slug: string;
  title: string;
  received: number;
  total: number;
  percent: number;
  speed: number;
  state: 'preparing' | 'downloading' | 'installing' | 'done' | 'error' | 'canceled';
  message?: string;
}

export interface SyncResult {
  total: number;
  fetched: number;
  updatedAt: number;
}

export interface AppStats {
  installed: number;
  updates: number;
  catalogTotal: number;
  diskUsage: number;
  lastSyncAt: number;
}

export interface ToastMessage {
  kind: 'info' | 'success' | 'error';
  text: string;
}

export interface CheckResult {
  checked: number;
  updates: number;
  unchecked: number;
}

/** 安装信息：安装版取 exe 所在目录，便携版取 exe 所在文件夹 */
export interface AppInfo {
  name: string;
  version: string;
  packaged: boolean;
  portable: boolean;
  installDir: string;
  installFolder: string;
  dataDir: string;
}

export type LaunchResult =
  | { ok: true; pid?: number; elevated: boolean; fallback?: boolean; warning?: string }
  | { ok: false; code: 'CANCELED' | 'ELEVATION' | 'ERROR'; message: string };
