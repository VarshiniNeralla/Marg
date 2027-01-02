import { useCallback, useRef, useState, type SetStateAction } from 'react';
import { useAuthStore } from '@store/authStore';

/**
 * Remembers where someone was in a list, so that a refresh (or opening an item and coming back) does not throw them
 * back to page 1. Kept per browser tab and per person, in sessionStorage: a new tab starts at the beginning.
 */
const PREFIX = 'sitesurelabs-view:';

export function readView<T>(key: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return fallback;
    const value = JSON.parse(raw) as T;
    return value !== null && typeof value === typeof fallback ? value : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* then it only lasts until the next refresh */ }
}

/** `useState` that survives a refresh. `name` must be unique; put the id in it when a screen exists once per item. */
export function useStickyState<T>(name: string, initial: T): [T, (next: SetStateAction<T>) => void] {
  const userId = useAuthStore(s => s.user?.id ?? '');
  const key = `${PREFIX}${userId}:${name}`;
  const first = useRef(initial).current;
  const [held, setHeld] = useState(() => ({ key, value: readView(key, first) }));
  // The same screen can switch to another item (other tower, other floor) without being mounted again.
  const value = held.key === key ? held.value : readView(key, first);

  const set = useCallback((next: SetStateAction<T>) => {
    setHeld(h => {
      const now = h.key === key ? h.value : readView(key, first);
      const changed = typeof next === 'function' ? (next as (prev: T) => T)(now) : next;
      write(key, changed);
      return { key, value: changed };
    });
  }, [key, first]);
  return [value, set];
}

export interface StickyPage { page: number; of: string }
const FIRST: StickyPage = { page: 1, of: '' };

/** The remembered page, but only for the list it was chosen in: another filter starts at page 1. */
export function pageFor(saved: StickyPage, listKey: string): number {
  return saved.of === listKey && Number.isInteger(saved.page) && saved.page > 0 ? saved.page : 1;
}

/**
 * A page number that survives a refresh. `listKey` describes what is listed (filters, sort order, chosen tower).
 *
 * The number may be higher than the pages there are now, because after a refresh the list is still empty for a moment.
 * Limit it where it is shown (`Math.min(page, pages)`); never write the limited number back while loading.
 */
export function useStickyPage(
  name: string, listKey: string | readonly unknown[] = '',
): [number, (next: SetStateAction<number>) => void] {
  const of = typeof listKey === 'string' ? listKey : listKey.join('|');
  const [saved, setSaved] = useStickyState<StickyPage>(name, FIRST);
  const setPage = useCallback((next: SetStateAction<number>) => {
    setSaved(s => ({ page: typeof next === 'function' ? next(pageFor(s, of)) : next, of }));
  }, [setSaved, of]);
  return [pageFor(saved, of), setPage];
}
