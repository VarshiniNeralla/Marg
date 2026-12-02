import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./writeQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./writeQueue')>()),
  enqueueWrite: vi.fn(),
  flushWriteQueue: vi.fn(),
}));

const newPins = [
  { id: 'n1', floorPlanId: 'fp-5', floorId: 'f5', towerId: 't1', projectId: 'p1', x: 10, y: 20, flatName: 'Flat 01', roomName: 'Kitchen', sequenceNumber: 1 },
  { id: 'n2', floorPlanId: 'fp-5', floorId: 'f5', towerId: 't1', projectId: 'p1', x: 30, y: 40, flatName: 'Flat 01', roomName: 'Living', sequenceNumber: 2 },
];

vi.mock('@/services/workflowApiService', () => ({
  workflowApiService: {
    snapshot: vi.fn(async () => { throw new Error('offline'); }),
    bulkCopyPins: vi.fn(async (body: { replaceExisting?: boolean }) => ({
      pins: newPins,
      copied: [{ floorId: 'f5', floor: 'Floor 5', floorPlanId: 'fp-5', pins: 2, replaced: body.replaceExisting ? 1 : 0, keptWithPhotos: 1 }],
      skipped: [],
    })),
  },
}));

import { useWorkflowStore } from './workflowStore';
import { workflowApiService } from '@/services/workflowApiService';

describe('copying capture points to many floors', () => {
  beforeEach(() => {
    useWorkflowStore.setState({
      projects: [{ id: 'p1', name: 'P', floors: 2 }],
      towers: [{ id: 't1', projectId: 'p1', name: 'Tower 1', floors: 2 }],
      floors: [{ id: 'f1', towerId: 't1', number: 1, label: 'Floor 1' }, { id: 'f5', towerId: 't1', number: 5, label: 'Floor 5' }],
      floorPlans: [{ id: 'fp-5', towerId: 't1', floorId: 'f5', floorLabel: 'Floor 5' }],
      capturePins: [
        { id: 'old-empty', floorPlanId: 'fp-5', floorId: 'f5', towerId: 't1', projectId: 'p1', x: 1, y: 1, flatName: 'Flat 09', roomName: 'Old', captureIds: [], isPredefined: true, sequenceNumber: 1 },
        { id: 'with-photo', floorPlanId: 'fp-5', floorId: 'f5', towerId: 't1', projectId: 'p1', x: 2, y: 2, flatName: 'Flat 08', roomName: 'Study', captureIds: ['c1'], sequenceNumber: 2 },
      ],
    } as never);
  });

  it('replace mode sends the flag, swaps the empty point for the new ones and keeps the point with photos', async () => {
    const res = await useWorkflowStore.getState().bulkCopyPinsToFloors({
      sourceFloorId: 'f1', targetFloorIds: ['f5'], replaceExisting: true,
    });
    expect(workflowApiService.bulkCopyPins).toHaveBeenCalledWith(expect.objectContaining({ replaceExisting: true, targetFloorIds: ['f5'] }));
    const ids = useWorkflowStore.getState().capturePins.map(p => p.id).sort();
    expect(ids).toEqual(['n1', 'n2', 'with-photo']);
    expect(res.copied).toEqual([{ floor: 'Floor 5', pins: 2, replaced: 1, keptWithPhotos: 1 }]);
    expect(res.pinsCopied).toBe(2);
  });

  it('import mode (no replace flag) leaves every existing point alone', async () => {
    vi.mocked(workflowApiService.bulkCopyPins).mockResolvedValueOnce({
      pins: [], copied: [], skipped: [{ floorId: 'f5', floor: 'Floor 5', reason: 'already has capture points' }],
    });
    const res = await useWorkflowStore.getState().bulkCopyPinsToFloors({ sourceFloorId: 'f1', targetFloorIds: ['f5'] });
    expect(res.skipped).toEqual([{ floor: 'Floor 5', reason: 'already has capture points' }]);
    expect(useWorkflowStore.getState().capturePins.map(p => p.id).sort()).toEqual(['old-empty', 'with-photo']);
  });
});
