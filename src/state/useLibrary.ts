import { useCallback, useEffect, useRef, useState } from 'react';
import type { LibraryEntry } from '@shared/types';
import { api } from '../lib/api';

/** 两个窗口都优先使用已提交的库通知。忽略比该通知更早发出的读取结果。 */
export function useLibrary() {
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const generation = useRef(0);
  const refreshLibrary = useCallback(async () => {
    const request = ++generation.current;
    try {
      const items = await api().library.list();
      if (request === generation.current) setLibrary(items);
    } catch (error) {
      if (request === generation.current) throw error;
    }
  }, []);

  useEffect(() => {
    const off = api().on.library(items => {
      generation.current++;
      setLibrary(items);
    });
    return () => {
      generation.current++;
      off();
    };
  }, []);

  return { library, refreshLibrary };
}
