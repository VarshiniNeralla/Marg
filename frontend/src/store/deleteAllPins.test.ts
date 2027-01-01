import { beforeEach, describe, expect, it, vi } from 'vitest';

const pending = vi.hoisted(() => {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0,
  });
  return new Set<string>();
});
vi.mock('./writeQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./writeQueue')>()),
  enqueueWrite: vi.fn(),
  flushWriteQueue: vi.fn(),
  isPinWritePending: (id: string) => pending.has(id),
}));
vi.mock('@/services/workflowApiService', () => ({
  workflowApiService: { copyPinsFromFloor: vi.fn(async () => ({ copiedCount: 0, pins: [] })) },
}));

import { useWorkflowStore } from './workflowStore';
import { useAuthStore } from './authStore';
import { enqueueWrite } from './writeQueue';
import { workflowApiService } from '@/services/workflowApiService';
import { addTombstones, isTombstoned, removeTombstones } from './tombstones';

const pin = (id: string, n: number, plan = 'fp1', floor = 'f1', captureIds: string[] = []) =>
  ({ id, floorPlanId: plan, floorId: floor, towerId: 't', projectId: 'p', roomId: `r-${id}`, x: n, y: n, flatName: 'Flat 01', roomName: `Room ${n}`, sequenceNumber: n, captureIds });

describe('deleting many points at once', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pending.clear();
    useAuthStore.setState({ user: { id: 'u', name: 'A', role: 'admin' }, isAuthenticated: true } as never);
    useWorkflowStore.setState({
      floors: [{ id: 'f1', towerId: 't', number: 22, label: 'Floor 22' }, { id: 'f2', towerId: 't', number: 23, label: 'Floor 23' }],
      capturePins: [pin('a', 1), pin('b', 2), pin('c', 3, 'fp1', 'f1', ['cap']), pin('z', 1, 'fp2', 'f2')],
      rooms: ['a', 'b', 'c', 'z'].map(i => ({ id: `r-${i}`, floorId: 'f1' })),
      captures: [{ id: 'cap', roomId: 'r-c' }],
      tours: [{ id: 'tour', captureId: 'cap' }],
    } as never);
  });

  it('sends one request, and renumbers what is left', () => {
    useWorkflowStore.getState().deleteCapturePins('fp1', ['a', 'b']);
    const s = useWorkflowStore.getState();
    expect(s.capturePins.map(p => [p.id, p.sequenceNumber]).sort()).toEqual([['c', 1], ['z', 1]]);
    expect(s.captures).toHaveLength(1);
    expect(s.rooms.map(r => r.id)).toEqual(['r-c', 'r-z']);
    const deletes = vi.mocked(enqueueWrite).mock.calls.filter(c => c[0].startsWith('delete'));
    expect(deletes.map(c => [c[0], c[1]])).toEqual([['deleteCapturePins', ['fp1', ['a', 'b'], false]]]);
  });

  it('says so when photos go too, and drops them and their tours', () => {
    useWorkflowStore.getState().deleteCapturePins('fp1', ['a', 'b', 'c']);
    const s = useWorkflowStore.getState();
    expect([s.capturePins.length, s.captures.length, s.tours.length]).toEqual([1, 0, 0]);
    expect(vi.mocked(enqueueWrite).mock.calls.find(c => c[0] === ('deleteCapturePins' as never))?.[1]).toEqual(['fp1', ['a', 'b', 'c'], true]);
  });

  it('does nothing for a field engineer', () => {
    useAuthStore.setState({ user: { id: 'u', name: 'E', role: 'field_engineer' } } as never);
    useWorkflowStore.getState().deleteCapturePins('fp1', ['a']);
    expect(useWorkflowStore.getState().capturePins).toHaveLength(4);
  });

  it('a point the server kept can come back', () => {
    addTombstones('a', 'b');
    removeTombstones('a');
    expect([isTombstoned('a'), isTombstoned('b')]).toEqual([false, true]);
  });

  it('import explains that the source floor is still being saved instead of asking the server', async () => {
    pending.add('b');
    const args = { targetFloorId: 'f2', sourceFloorId: 'f1' };
    await expect(useWorkflowStore.getState().copyPinsFromFloor(args as never)).rejects.toThrow('Floor 22 still has 1 point being saved');
    expect(workflowApiService.copyPinsFromFloor).not.toHaveBeenCalled();
  });
});
