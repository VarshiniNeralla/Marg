import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0,
  });
});
const never = vi.hoisted(() => () => new Promise(() => undefined));
vi.mock('@/services/workflowApiService', () => ({
  workflowApiService: { createCapturePin: never, updateCapturePin: never, deleteFloorPlan: never, createAuditLog: never },
}));

import { enqueueWrite, unsentWritesForTowers } from './writeQueue';

const towerOf = (id: string) => ({ p1: 'a', p2: 'b' } as Record<string, string>)[id];
const check = (...towers: string[]) => unsentWritesForTowers(towers, towerOf);

describe('unsent changes of a tower', () => {
  it('finds only changes that matter to these towers, and waits for what cannot be traced', () => {
    expect(check('a', 'b')).toBeNull();
    enqueueWrite('updateCapturePin', ['p1', { x: 1 }] as never);
    expect([check('a'), check('b')]).toEqual(['waiting', null]);
    enqueueWrite('createCapturePin', [{ id: 'new', towerId: 'b' }] as never);
    expect([check('b'), check('c')]).toEqual(['waiting', null]);
    enqueueWrite('deleteFloorPlan', ['gone'] as never);
    expect(check('c')).toBe('waiting');
  });
});
