import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0,
  });
  return { unsent: null as null | 'waiting' | 'failed', flushed: 0, resynced: [] as string[], wait: undefined as undefined | Promise<void>, dropped: [] as string[] };
});
vi.mock('./writeQueue', () => ({ unsentWritesForTowers: () => h.unsent, flushWriteQueue: () => { h.flushed += 1; } }));
vi.mock('./authStore', () => ({ useAuthStore: { getState: () => ({ user: { id: 'u' } }) } }));
vi.mock('./workflowStore', () => ({
  useWorkflowStore: { getState: () => ({ capturePins: [], floorPlans: [], resyncFromServer: async (id: string) => { h.resynced.push(id); await h.wait; }, dropReplacedPins: (ids: string[]) => void h.dropped.push(...ids) }) },
}));
vi.mock('@/services/workflowApiService', () => ({ workflowApiService: { listTowerImports: vi.fn(), startTowerImport: vi.fn(), startPointsCopy: vi.fn(), listReplacedPins: vi.fn() } }));

import { workflowApiService, type TowerImportJob } from '@/services/workflowApiService';
import { copySummary, copyTitle, towerImportPct, towerImportProgress, useTowerImportStore } from './towerImports';

const list = vi.mocked(workflowApiService.listTowerImports);
const begin = vi.mocked(workflowApiService.startTowerImport);
const job = (over: Partial<TowerImportJob> = {}) => ({
  jobId: 'j', projectId: 'p', state: 'running', floorsTotal: 50, floorsDone: 8, pinsCopied: 1290, floorsCopied: 8, ...over,
}) as TowerImportJob;
const store = () => useTowerImportStore.getState();

describe('tower copies', () => {
  beforeEach(() => {
    list.mockReset(); begin.mockReset();
    h.unsent = null; h.flushed = 0; h.resynced = []; h.wait = undefined; h.dropped = [];
    store().clear();
  });

  it('shows the real numbers', () => {
    expect(towerImportProgress(job())).toBe('8 of 50 floors · 1,290 points');
    expect([towerImportPct(job()), towerImportPct(job({ floorsTotal: 0 }))]).toEqual([16, 0]);
  });

  it('does not start while changes are still waiting in this browser', async () => {
    h.unsent = 'waiting';
    await expect(store().start({ sourceTowerId: 'a', targetTowerId: 'b' })).rejects.toThrow('still being saved');
    h.unsent = 'failed';
    await expect(store().start({ sourceTowerId: 'a', targetTowerId: 'b' })).rejects.toThrow('could not be saved');
    expect([begin.mock.calls.length, h.flushed]).toEqual([0, 2]);
  });

  it('loads the new data once, when a copy it was following ends', async () => {
    begin.mockResolvedValue(job({ state: 'queued', floorsDone: 0 }));
    await store().start({ sourceTowerId: 'a', targetTowerId: 'b' });
    list.mockResolvedValue([job()]);
    await store().refresh();
    expect(h.resynced).toEqual([]);
    list.mockResolvedValue([job({ state: 'completed', floorsDone: 50 })]);
    await store().refresh();
    await store().refresh();
    expect(h.resynced).toEqual(['p']);
  });

  it('announces the end only after the copied plans are on this screen, also when reading them fails', async () => {
    for (const ok of [true, false]) {
      store().clear();
      list.mockResolvedValue([job()]);
      await store().refresh();
      let settle: () => void = () => undefined;
      h.wait = new Promise((yes, no) => { settle = ok ? yes : () => no(new Error('offline')); });
      list.mockResolvedValue([job({ state: 'completed', floorsDone: 50 })]);
      const last = store().refresh();
      await new Promise(r => { setTimeout(r, 0); });
      expect(store().jobs.map(j => [j.state, j.floorsDone])).toEqual([['running', 50]]);
      settle();
      await last;
      expect(store().jobs[0].state).toBe('completed');
    }
  });

  it('copying points: waits for unsent changes, then drops exactly the points the server replaced', async () => {
    const args = { towerId: 't', sourceFloorId: 'f2', targetFloorIds: ['f3'], replaceExisting: true };
    h.unsent = 'waiting';
    await expect(store().startPoints(args)).rejects.toThrow('changes to this tower are still being saved');
    h.unsent = null;
    const points = { kind: 'points', sourceFloor: 'Floor 2', targetTowerName: 'Tower 4' } as const;
    vi.mocked(workflowApiService.startPointsCopy).mockResolvedValue(job({ ...points, state: 'queued' }));
    vi.mocked(workflowApiService.listReplacedPins).mockResolvedValue(['old1', 'old2']);
    await store().startPoints(args);
    expect(workflowApiService.startPointsCopy).toHaveBeenCalledWith({ sourceFloorId: 'f2', targetFloorIds: ['f3'], replaceExisting: true });
    expect(copyTitle(store().jobs[0])).toBe('Copying points from Floor 2');
    list.mockResolvedValue([job({ ...points, state: 'completed', floorsReplaced: 1, floorsCopied: 41, pinsCopied: 7708 })]);
    await store().refresh();
    expect([h.dropped, h.resynced]).toEqual([['old1', 'old2'], ['p']]);
    expect([copyTitle(store().jobs[0]), copySummary(store().jobs[0])]).toEqual(['Points copied in Tower 4', '7,708 points on 41 floors']);
  });

  it('a lost connection keeps the last known progress and says so', async () => {
    list.mockResolvedValue([job()]);
    await store().refresh();
    list.mockRejectedValue(new Error('offline'));
    await store().refresh();
    expect([store().jobs.length, store().offline]).toEqual([1, true]);
  });

  it('a slow older list does not hide a copy that was just started', async () => {
    let answer: (v: TowerImportJob[]) => void = () => undefined;
    list.mockReturnValue(new Promise(r => { answer = r; }));
    const slow = store().refresh();
    begin.mockResolvedValue(job());
    await store().start({ sourceTowerId: 'a', targetTowerId: 'b' });
    answer([]);
    await slow;
    expect(store().jobs.map(j => j.jobId)).toEqual(['j']);
  });
});
