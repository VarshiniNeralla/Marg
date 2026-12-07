import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

import { newCaptureId } from './workflowStore';

describe('newCaptureId', () => {
  it('two devices on the same counter never produce the same capture id', () => {
    const device1 = Array.from({ length: 500 }, () => newCaptureId('c3264324755868'));
    const device2 = Array.from({ length: 500 }, () => newCaptureId('c3264324755868'));
    expect(new Set([...device1, ...device2]).size).toBe(1000);
  });

  it('keeps the counter as the trailing digits so the id counter still advances', () => {
    expect(/-3264324755868$/.test(newCaptureId('c3264324755868'))).toBe(true);
  });
});
