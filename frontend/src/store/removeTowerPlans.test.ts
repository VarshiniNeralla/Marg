import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0,
  });
});
vi.mock('./writeQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./writeQueue')>()), enqueueWrite: vi.fn(), flushWriteQueue: vi.fn(),
}));
vi.mock('@/services/workflowApiService', () => ({ workflowApiService: { removeTowerFloorPlans: vi.fn() } }));

import { useWorkflowStore } from './workflowStore';
import { useAuthStore } from './authStore';
import { enqueueWrite } from './writeQueue';
import { workflowApiService } from '@/services/workflowApiService';

const api = vi.mocked(workflowApiService.removeTowerFloorPlans);
const state = () => useWorkflowStore.getState();

describe('removing all floor plans of a tower', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.mockReset();
    useAuthStore.setState({ user: { id: 'u', name: 'A', role: 'admin' }, isAuthenticated: true } as never);
    const n = ['1', '2', '9'];
    useWorkflowStore.setState({
      towers: [{ id: 't', projectId: 'p', name: 'Tower 6' }],
      floors: n.map(i => ({ id: `f${i}`, towerId: i === '9' ? 'other' : 't', label: `Floor ${i}`, floorPlanId: `fp${i}` })),
      floorPlans: n.map(i => ({ id: `fp${i}`, floorId: `f${i}`, floorLabel: `Floor ${i}` })),
      capturePins: n.map(i => ({ id: `p${i}`, floorPlanId: `fp${i}`, floorId: `f${i}`, roomId: `r${i}`, sequenceNumber: 1, captureIds: [] })),
      rooms: n.map(i => ({ id: `r${i}`, floorId: `f${i}` })), captures: [], tours: [],
      resyncFromServer: vi.fn(async () => undefined),
    } as never);
  });
  const run = (ids: string[]) => state().removeTowerFloorPlans({ towerId: 't', floorPlanIds: ids, includeCaptured: false });

  it('drops only what the server removed, without queueing a second delete', async () => {
    api.mockResolvedValue({ removedPlanIds: ['fp1'], keptPlanIds: ['fp2'], removedPinIds: ['p1'] });
    expect(await run(['fp1', 'fp2'])).toEqual({ removed: 1, kept: ['Floor 2'] });
    expect(state().floorPlans.map(f => f.id)).toEqual(['fp2', 'fp9']);
    expect(state().capturePins.map(p => p.id).sort()).toEqual(['p2', 'p9']);
    expect(state().floors.map(f => f.floorPlanId)).toEqual([undefined, 'fp2', 'fp9']);
    expect(vi.mocked(enqueueWrite).mock.calls.filter(c => c[0].startsWith('delete'))).toEqual([]);
  });

  it('reports the result without waiting for the whole project to be read again', async () => {
    useWorkflowStore.setState({ resyncFromServer: vi.fn(() => new Promise<void>(() => undefined)) } as never);
    api.mockResolvedValue({ removedPlanIds: ['fp1'], keptPlanIds: [], removedPinIds: ['p1'] });
    expect(await run(['fp1'])).toEqual({ removed: 1, kept: [] });
    expect(state().resyncFromServer).toHaveBeenCalledWith('p');
  });

  it('changes nothing here when the server refuses', async () => {
    api.mockRejectedValue({ status: 422, message: 'no' });
    await expect(run(['fp1'])).rejects.toThrow('Stopped after removing 0 of 1');
    expect(state().floorPlans).toHaveLength(3);
  });

  it('drops replaced points, but never one that has a photo here', () => {
    useWorkflowStore.setState(s => ({ capturePins: s.capturePins.map(p => (p.id === 'p2' ? { ...p, captureIds: ['photo'] } : p)) }));
    state().dropReplacedPins(['p1', 'p2']);
    expect(state().capturePins.map(p => p.id).sort()).toEqual(['p2', 'p9']);
  });

  it('is refused for a field engineer', async () => {
    useAuthStore.setState({ user: { id: 'u', name: 'E', role: 'field_engineer' } } as never);
    await expect(run(['fp1'])).rejects.toThrow('Only managers');
    expect(api).not.toHaveBeenCalled();
  });
});
