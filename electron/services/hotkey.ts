interface ShortcutRegistry {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export class PanelHotkey {
  private current: string | null = null;
  private readonly registry: ShortcutRegistry;
  private readonly toggle: () => void;

  constructor(registry: ShortcutRegistry, toggle: () => void) {
    this.registry = registry;
    this.toggle = toggle;
  }

  get active(): string | null {
    return this.current;
  }

  /** 保留旧注册直到新键注册和持久化都成功。同一个键只保存设置。 */
  change<T>(requested: string, save: (value: string) => T): T {
    const next = requested.split('+').map(part => part.trim()).join('+');
    if (!next || next.split('+').some(part => !part)) throw new Error('请输入有效的快捷键');
    const old = this.current;
    if (old && old.toLowerCase() === next.toLowerCase()) return save(old);
    let registered = false;
    try {
      registered = this.registry.register(next, this.toggle);
    } catch {
      throw new Error('快捷键格式无效，请修改组合键');
    }
    if (!registered) throw new Error('快捷键无法注册，请检查格式或是否被占用');
    let result: T;
    try {
      result = save(next);
    } catch (error) {
      this.registry.unregister(next);
      throw error;
    }
    this.current = next;
    if (old) this.registry.unregister(old);
    return result;
  }
}
