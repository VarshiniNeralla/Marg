import { describe, expect, it } from 'vitest';
import { computeDashboardStats, type WorkflowData } from './workflowSelectors';

const data = {
  projects: [
    { id: 'p1', name: 'A', status: 'active' },
    { id: 'p2', name: 'B', status: 'active', archived: true },
  ],
  towers: [{ id: 't1', projectId: 'p1' }, { id: 't2', projectId: 'p2' }],
  floors: [], flats: [{ id: 'x', projectId: 'p1' }, { id: 'y', projectId: 'p2' }],
  rooms: [{ id: 'r1', projectId: 'p1' }, { id: 'r2', projectId: 'p2' }],
  captures: [
    { id: 'c1', projectId: 'p1', roomId: 'r1', status: 'review', capturedAt: new Date().toISOString() },
    { id: 'c2', projectId: 'p2', roomId: 'r2', status: 'review', capturedAt: new Date().toISOString() },
  ],
  tours: [{ id: 'u1', projectId: 'p1', status: 'published' }, { id: 'u2', projectId: 'p2', status: 'published' }],
  floorPlans: [], defects: [], notifications: [], auditLogs: [], users: [],
} as unknown as WorkflowData;

describe('computeDashboardStats', () => {
  it('does not count anything that belongs to an archived project', () => {
    const s = computeDashboardStats(data);
    expect(s).toMatchObject({
      projectCount: 1, towerCount: 1, flatCount: 1, roomCount: 1, captureCount: 1,
      capturesLast7Days: 1, publishedTourCount: 1, pendingReviews: 1, tourCount: 1,
    });
  });
});
