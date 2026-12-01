import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./writeQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./writeQueue')>()),
  enqueueWrite: vi.fn(),
  flushWriteQueue: vi.fn(),
}));

const serverReply = {
  floors: [
    { id: 't4-f1-new', towerId: 't4', number: 1, label: 'Floor 1' },
    { id: 't4-f2', towerId: 't4', number: 2, label: 'Floor 2' },       // existed here, had no plan
  ],
  floorPlans: [
    { id: 'fp-new-1', towerId: 't4', floorId: 't4-f1-new', floorLabel: 'Floor 1' },
    { id: 'fp-new-2', towerId: 't4', floorId: 't4-f2', floorLabel: 'Floor 2' },
  ],
  pins: [
    { id: 'pin-new-1', floorPlanId: 'fp-new-1', floorId: 't4-f1-new', towerId: 't4', projectId: 'p1', x: 10, y: 20, flatName: 'Flat 01', roomName: 'Kitchen', sequenceNumber: 1 },
    { id: 'pin-new-2', floorPlanId: 'fp-new-2', floorId: 't4-f2', towerId: 't4', projectId: 'p1', x: 30, y: 40, flatName: 'Flat 02', roomName: 'Living', sequenceNumber: 1 },
  ],
  imported: [{ floor: 'Floor 1', pins: 1 }, { floor: 'Floor 2', pins: 1 }],
  skipped: [{ floor: 'Floor 3', reason: 'already has a floor plan' }],
  floorsCreated: 1,
};

vi.mock('@/services/workflowApiService', () => ({
  workflowApiService: { importTowerLayout: vi.fn(async () => serverReply) },
}));

import { useWorkflowStore } from './workflowStore';

describe('importing one tower into another', () => {
  beforeEach(() => {
    useWorkflowStore.setState({
      projects: [{ id: 'p1', name: 'P', floors: 5 }],
      towers: [{ id: 't1', projectId: 'p1', name: 'Tower 1', floors: 3 }, { id: 't4', projectId: 'p1', name: 'Tower 4', floors: 2 }],
      floors: [
        { id: 't4-f2', towerId: 't4', number: 2, label: 'Floor 2' },
        { id: 't4-f3', towerId: 't4', number: 3, label: 'Floor 3', floorPlanId: 'fp-own' },
      ],
      floorPlans: [{ id: 'fp-own', towerId: 't4', floorId: 't4-f3', floorLabel: 'Floor 3' }],
      capturePins: [{ id: 'pin-own', floorPlanId: 'fp-own', floorId: 't4-f3', towerId: 't4', projectId: 'p1', x: 1, y: 2, flatName: 'Flat 03', roomName: 'Study', captureIds: ['c1'], sequenceNumber: 1 }],
    } as never);
  });

  it('adds the imported floors, plans and points, and leaves what the tower already had exactly as it was', async () => {
    const before = useWorkflowStore.getState();
    const ownPlan = before.floorPlans[0];
    const ownPin = before.capturePins[0];
    const ownFloor = before.floors[1];

    const res = await useWorkflowStore.getState().importTowerLayout({ targetTowerId: 't4', sourceTowerId: 't1' });
    const s = useWorkflowStore.getState();

    expect(res.pinsCopied).toBe(2);
    expect(res.skipped).toEqual([{ floor: 'Floor 3', reason: 'already has a floor plan' }]);
    expect(s.floorPlans.map(f => f.id).sort()).toEqual(['fp-new-1', 'fp-new-2', 'fp-own']);
    expect(s.floorPlans.find(f => f.id === 'fp-own')).toBe(ownPlan);
    expect(s.capturePins.find(p => p.id === 'pin-own')).toBe(ownPin);
    expect(s.floors.find(f => f.id === 't4-f3')).toBe(ownFloor);
    expect(s.floors.find(f => f.id === 't4-f2')?.floorPlanId).toBe('fp-new-2');
    expect(s.floors.find(f => f.id === 't4-f1-new')).toMatchObject({ towerId: 't4', floorPlanId: 'fp-new-1' });
    expect(s.capturePins.filter(p => p.floorPlanId === 'fp-new-1')).toHaveLength(1);
    expect(s.capturePins.find(p => p.id === 'pin-new-1')).toMatchObject({ isPredefined: true, captureIds: [], source: 'copied' });
    expect(s.towers.find(t => t.id === 't4')?.floors).toBe(3);
    expect(s.projects[0].floors).toBe(6);
  });

  it('a second import does not duplicate anything already merged', async () => {
    await useWorkflowStore.getState().importTowerLayout({ targetTowerId: 't4', sourceTowerId: 't1' });
    await useWorkflowStore.getState().importTowerLayout({ targetTowerId: 't4', sourceTowerId: 't1' });
    const s = useWorkflowStore.getState();
    expect(s.floorPlans).toHaveLength(3);
    expect(s.capturePins).toHaveLength(3);
    expect(s.floors).toHaveLength(3);
  });
});
