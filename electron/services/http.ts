import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { setTimeout as sleep } from 'node:timers/promises';
import { MAX_RETRY, REQUEST_TIMEOUT, SITE_ORIGIN, USER_AGENT } from '../shared/constants';

export interface FetchTextResult {
  body: string;
  headers: Headers;
  status: number;
}

function headersFor(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'User-Agent': USER_AGENT,
    'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
    Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
    Referer: `${SITE_ORIGIN}/`,
    ...extra,
  };
}

/** 外部取消同时截断当前请求和重试等待。每次尝试单独计时。 */
export async function fetchText(
  url: string,
  extraHeaders: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<FetchTextResult> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RETRY; attempt += 1) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT);
    try {
      const response = await fetch(url, {
        headers: headersFor(extraHeaders),
        redirect: 'follow',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }
      const body = await response.text();
      signal?.throwIfAborted();
      return { body, headers: response.headers, status: response.status };
    } catch (error) {
      signal?.throwIfAborted();
      lastError = timeout.aborted ? new Error('请求超时') : error;
      if (attempt < MAX_RETRY) await sleep(400 * attempt * attempt, undefined, { signal });
    }
  }
  throw new Error(`请求失败：${(lastError as Error)?.message ?? '未知错误'}`);
}

export async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<{ data: T; headers: Headers }> {
  const { body, headers } = await fetchText(url, { Accept: 'application/json' }, signal);
  return { data: JSON.parse(body) as T, headers };
}

export interface DownloadOptions {
  url: string;
  targetPath: string;
  referer?: string;
  onProgress?: (received: number, total: number) => void;
  signal?: AbortSignal;
}

/** 单次流式传输。pipeline 在首次写入前接管背压、异常和取消，关闭文件后才返回。 */
export async function downloadToFile(options: DownloadOptions): Promise<{ bytes: number; total: number }> {
  const { url, targetPath, referer, onProgress, signal } = options;
  const timeout = AbortSignal.timeout(120_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let created = false;
  try {
    combined.throwIfAborted();
    const response = await fetch(url, {
      headers: headersFor(referer ? { Referer: referer } : {}),
      redirect: 'follow',
      signal: combined,
    });
    if (response.status !== 200 || !response.body || /text\/html/i.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel();
      throw new Error(`下载失败，未收到有效文件（HTTP ${response.status}）`);
    }
    combined.throwIfAborted();
    const total = response.headers.has('content-encoding') ? 0 : Number(response.headers.get('content-length') ?? 0);
    let bytes = 0;
    const progress = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.byteLength;
        onProgress?.(bytes, total);
        callback(null, chunk);
      },
    });
    const source = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
    const output = createWriteStream(targetPath, { flags: 'wx' });
    output.once('open', () => { created = true; });
    await pipeline(source, progress, output, { signal: combined });
    combined.throwIfAborted();
    if (!bytes || (total > 0 && bytes !== total)) throw new Error('下载文件为空或长度不完整');
    return { bytes, total };
  } catch (error) {
    if (created) {
      await rm(targetPath, { force: true }).catch((cause) => console.warn('[download] 清理临时文件失败', cause));
    }
    if (timeout.aborted && !signal?.aborted) throw new Error('下载超时，请重试');
    throw error;
  }
}
