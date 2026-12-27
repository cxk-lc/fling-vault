import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { dataDir } from './paths';

/** 只发布已提交的快照。调用方拿到的对象可以安全地用作下一次写入的草稿。 */
export class JsonStore<T extends object> {
  private readonly file: string;
  private cache: T | undefined;
  private readonly fallback: T;
  private readonly validate: (value: T) => boolean;

  constructor(fileName: string, fallback: T, validate: (value: T) => boolean = () => true) {
    this.file = path.join(dataDir(), fileName);
    this.fallback = fallback;
    this.validate = validate;
  }

  private parse(text: string): T {
    let value: T;
    try {
      value = JSON.parse(text) as T;
    } catch {
      throw new Error(`${path.basename(this.file)} 格式损坏，已保留原文件，请恢复备份后重试`);
    }
    if (!value || typeof value !== 'object' || !this.validate(value)) {
      throw new Error(`${path.basename(this.file)} 内容异常，已保留原文件`);
    }
    return value;
  }

  read(): T {
    if (!this.cache) {
      try {
        this.cache = this.parse(readFileSync(this.file, 'utf8'));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        this.cache = structuredClone(this.fallback);
      }
    }
    return structuredClone(this.cache);
  }

  write(value: T): T {
    // 覆盖前检查旧文件，防止首次读取失败后以默认值覆盖用户资料。
    if (!this.cache) this.read();
    const serialized = JSON.stringify(value, null, 2);
    const snapshot = this.parse(serialized);
    const tmp = `${this.file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, serialized, { encoding: 'utf8', flag: 'wx' });
      renameSync(tmp, this.file);
    } catch (error) {
      try {
        rmSync(tmp, { force: true });
      } catch (cleanupError) {
        console.warn('[store] 未能清理本次临时文件', cleanupError);
      }
      throw error;
    }
    this.cache = snapshot;
    return structuredClone(snapshot);
  }
}
