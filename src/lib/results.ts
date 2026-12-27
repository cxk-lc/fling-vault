import type { CatalogEntry, LibraryEntry } from '@shared/types';
import type { SortKey } from '../components/Toolbar';
import { matchScore } from './format';

type Row = { entry: CatalogEntry; installed?: LibraryEntry };

/** 空查询时所有条目同分，沿用用户选择的次序。 */
export function rankResults(source: Row[], query: string, sort: SortKey): Row[] {
  const compare = (a: Row, b: Row) => {
    if (sort === 'name') return a.entry.title.localeCompare(b.entry.title, 'zh-Hans-CN');
    if (sort === 'installed') return (b.installed?.installedAt ?? 0) - (a.installed?.installedAt ?? 0);
    return b.entry.lastUpdated.localeCompare(a.entry.lastUpdated, 'en', { numeric: true });
  };
  if (!query.trim()) return [...source].sort(compare);
  return source
    .map((item) => ({ item, score: matchScore(item.entry.keywords, query) }))
    .filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score || compare(a.item, b.item))
    .map(row => row.item);
}
