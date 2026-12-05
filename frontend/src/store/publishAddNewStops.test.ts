import { beforeEach, describe, expect, it, vi } from 'vitest';

// The auth store persists to localStorage; the node test environment has none.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, String(v)); },
    removeItem: (k: string) => { mem.delete(k); },
    clear: () => mem.clear(),
  };
});

vi.mock('./writeQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./writeQueue')>()),
  enqueueWrite: vi.fn(),
  flushWriteQueue: vi.fn(),
}));
vi.mock('@/services/workflowApiService', () => ({
  workflowApiService: { createTour: vi.fn(async () => ({})), snapshot: vi.fn(async () => { throw new Error('offline'); }) },
}));

import { useWorkflowStore, formatPublishFloorPlanTourMessage } from './workflowStore';
import { useAuthStore } from './authStore';

const cap = (id: string) => ({
  id, processingStatus: 'completed', mediaAssets: [{ processed_panorama_url: `https://x/${id}.jpg`, thumbnail_url: `https://x/${id}-t.jpg` }],
});
const pin = (id: string, seq: number, captureIds: string[]) => ({
  id, floorPlanId: 'fp1', floorId: 'f1', towerId: 't1', projectId: 'p1', roomId: `r-${id}`,
  x: seq * 10, y: 10, flatName: 'Flat 01', roomName: `Room ${seq}`, sequenceNumber: seq, captureIds,
});
const stepOf = (pinId: string, seq: number, captureId: string) => ({
  pinId, captureId, sequenceNumber: seq, label: `Stop ${seq}`, panoramaUrl: `https://x/${captureId}.jpg`, thumbnailUrl: null,
});

describe('publishing new photos to an already published tour', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: 'u1', name: 'Eng One', email: 'e@x.com', role: 'field_engineer' } } as never);
    useWorkflowStore.setState({
      projects: [{ id: 'p1', name: 'P', floors: 1 }],
      towers: [{ id: 't1', projectId: 'p1', name: 'Tower 1', floors: 1 }],
      floors: [{ id: 'f1', towerId: 't1', number: 1, label: 'Floor 1' }],
      floorPlans: [{ id: 'fp1', towerId: 't1', floorId: 'f1', floorLabel: 'Floor 1' }],
      // pins 1 and 2 were published earlier; pin 3 got its photo afterwards
      capturePins: [pin('p-1', 1, ['c1']), pin('p-2', 2, ['c2']), pin('p-3', 3, ['c3'])],
      captures: [cap('c1'), cap('c2'), cap('c3')],
      tours: [{
        id: 'tour-1', floorPlanId: 'fp1', captureId: 'c1', status: 'published', viewCount: 7,
        uploadedByUserId: 'u1', uploadedBy: 'Eng One',
        steps: [stepOf('p-1', 1, 'c1'), stepOf('p-2', 2, 'c2')],
      }],
    } as never);
  });

  it('adds only the new stop, keeps the existing ones and the same tour id, creates no duplicate', () => {
    const res = useWorkflowStore.getState().publishFloorPlanTour('fp1', ['p-3'], { addOnly: true, silent: true });
    expect(res.addedStops).toBe(1);
    expect(res.publishedStops).toBe(3);
    const tours = useWorkflowStore.getState().tours;
    expect(tours).toHaveLength(1);
    expect(tours[0].id).toBe('tour-1');
    expect((tours[0] as unknown as { viewCount: number }).viewCount).toBe(7);
    const steps = (tours[0] as unknown as { steps: { pinId: string; captureId: string }[] }).steps;
    expect(steps.map(s => s.pinId)).toEqual(['p-1', 'p-2', 'p-3']);
    expect(steps[0].captureId).toBe('c1');
  });

  it('running it again adds nothing and leaves the tour unchanged', () => {
    const store = useWorkflowStore.getState();
    store.publishFloorPlanTour('fp1', ['p-3'], { addOnly: true, silent: true });
    const res = useWorkflowStore.getState().publishFloorPlanTour('fp1', ['p-1', 'p-2', 'p-3'], { addOnly: true, silent: true });
    expect(res.addedStops).toBe(0);
    expect(res.publishedStops).toBe(3);
    expect((useWorkflowStore.getState().tours[0] as unknown as { steps: unknown[] }).steps).toHaveLength(3);
    expect(formatPublishFloorPlanTourMessage(res)).toMatch(/nothing new/i);
  });

  it('does not touch an already published stop even if its pin now has a newer photo', () => {
    useWorkflowStore.setState({ captures: [cap('c1'), cap('c2'), cap('c3'), cap('c1b')] } as never);
    useWorkflowStore.setState(s => ({ capturePins: s.capturePins.map(p => (p.id === 'p-1' ? { ...p, captureIds: ['c1', 'c1b'] } : p)) }));
    useWorkflowStore.getState().publishFloorPlanTour('fp1', ['p-1', 'p-3'], { addOnly: true, silent: true });
    const steps = (useWorkflowStore.getState().tours[0] as unknown as { steps: { pinId: string; captureId: string }[] }).steps;
    expect(steps.find(s => s.pinId === 'p-1')?.captureId).toBe('c1');
    expect(steps.map(s => s.pinId)).toEqual(['p-1', 'p-2', 'p-3']);
  });
});
