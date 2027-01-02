import { beforeEach, describe, expect, it, vi } from 'vitest';

const kept = vi.hoisted(() => {
  const m = new Map<string, string>();
  const storage = {
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0,
  };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('sessionStorage', storage);
  return m;
});
import { pageFor, readView } from './useStickyPage';

describe('staying on the same page after a refresh', () => {
  beforeEach(() => kept.clear());

  it('keeps the page for the same list and starts another list at page 1', () => {
    expect(pageFor({ page: 4, of: 'tower-5|latest' }, 'tower-5|latest')).toBe(4);
    expect(pageFor({ page: 4, of: 'tower-5|latest' }, 'tower-6|latest')).toBe(1);
  });

  it('reads back what was saved, and ignores damaged values', () => {
    kept.set('a', JSON.stringify({ page: 3, of: 'x' }));
    expect(readView('a', { page: 1, of: '' })).toEqual({ page: 3, of: 'x' });
    for (const bad of ['{', 'null', '"text"']) {
      kept.set('a', bad);
      expect(readView('a', { page: 1, of: '' })).toEqual({ page: 1, of: '' });
    }
    for (const page of [0, -2, 1.5, Number.NaN]) expect(pageFor({ page, of: '' }, '')).toBe(1);
  });
});
