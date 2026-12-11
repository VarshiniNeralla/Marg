import { describe, expect, it } from 'vitest';
import {
  buildIstWeekBuckets, captureActivity, captureTrend, computeInsights, coverageGaps, projectBreakdown,
  recentCaptures, scopeAnalytics, startOfIstDay, startOfIstWeek, tourTrend, type AnalyticsInput,
} from './analyticsStats';

// Wed 2026-12-09 20:00 UTC = Thu 2026-12-10 01:30 IST
const NOW = Date.parse('2026-12-09T20:00:00Z');

const base = (): AnalyticsInput => ({
  projectId: 'all',
  projects: [{ id: 'p1', name: 'Alpha' }, { id: 'p2', name: 'Gone', archived: true }],
  towers: [{ id: 't1', projectId: 'p1', name: 'T1' }, { id: 't2', projectId: 'p2', name: 'T2' }],
  floors: [
    { id: 'f1', towerId: 't1' }, { id: 'f2', towerId: 't1' }, { id: 'f3', towerId: 't2' },
  ],
  floorPlans: [{ floorId: 'f1' }, { floorId: 'f3' }],
  captures: [
    { id: 'c1', projectId: 'p1', status: 'review', capturedAt: '2026-12-09T19:00:00Z' },
    { id: 'c2', projectId: 'p2', status: 'review', capturedAt: '2026-12-09T19:00:00Z' },
  ],
  tours: [
    { id: 'u1', projectId: 'p1', status: 'published', captureId: 'c1' },
    { id: 'u2', projectId: 'p1', status: 'published', captureId: 'missing' },
    { id: 'u3', projectId: 'p2', status: 'published', captureId: 'c2' },
    { id: 'u4', projectId: 'p1', status: 'draft' },
  ],
  pins: [
    { floorId: 'f1', captureIds: ['c1'] }, { floorId: 'f1', captureIds: [] },
    { floorId: 'f3', captureIds: ['c2'] },
  ],
  progress: [
    { floorId: 'f1', projectId: 'p1', towerId: 't1', analyzed: true, overallProgressPct: 40 },
    { floorId: 'f2', projectId: 'p1', towerId: 't1', analyzed: false, overallProgressPct: null },
  ],
});

describe('IST time helpers', () => {
  it('uses the IST day, not the UTC day', () => {
    // 20:00 UTC on the 9th is already the 10th in India.
    expect(new Date(startOfIstDay(NOW)).toISOString()).toBe('2026-12-09T18:30:00.000Z');
  });
  it('weeks start on Monday IST', () => {
    expect(new Date(startOfIstWeek(NOW)).toISOString()).toBe('2026-12-06T18:30:00.000Z'); // Mon 7 Dec 00:00 IST
    const b = buildIstWeekBuckets(NOW, 3);
    expect(b.map(x => x.label)).toEqual(['23 Nov', '30 Nov', '7 Dec']);
  });
  it('counts today / this week / last 7 days', () => {
    const caps = [
      { id: 'a', projectId: 'p', capturedAt: '2026-12-09T19:00:00Z' },   // today IST
      { id: 'b', projectId: 'p', capturedAt: '2026-12-09T10:00:00Z' },   // yesterday IST, same week
      { id: 'c', projectId: 'p', capturedAt: '2026-12-02T10:00:00Z' },   // last week
      { id: 'd', projectId: 'p', capturedAt: '2026-12-09T19:00:00' },    // bare timestamp = UTC
    ];
    expect(captureActivity(caps, NOW)).toEqual({ today: 2, thisWeek: 3, last7Days: 3 });
  });
});

describe('scoping', () => {
  it('ignores archived projects everywhere', () => {
    const s = scopeAnalytics(base());
    expect(s.projects.map(p => p.id)).toEqual(['p1']);
    expect(s.captures.map(c => c.id)).toEqual(['c1']);
    expect(s.tours.map(t => t.id)).toEqual(['u1', 'u2', 'u4']);
    expect(s.pins).toHaveLength(2);
    expect(s.floorPlans).toHaveLength(1);
  });
  it('floors mapped can never exceed floors', () => {
    const i = computeInsights(scopeAnalytics(base()));
    expect(i.floorsMapped).toBe(1);
    expect(i.floorsTotal).toBe(2);
    expect(i.floorPlanCoverage).toBe(50);
  });
  it('a selected archived project shows nothing', () => {
    const s = scopeAnalytics({ ...base(), projectId: 'p2' });
    expect(s.captures).toHaveLength(0);
  });
});

describe('insights', () => {
  it('counts published vs draft tours and sign-off backlog', () => {
    const i = computeInsights(scopeAnalytics(base()));
    expect(i.publishedTours).toBe(2);
    expect(i.draftTours).toBe(1);
    expect(i.tourSignOffBacklog).toBe(2);
    expect(i.pinCoverage).toBe(50);
  });
  it('average progress is null (not 0%) when nothing is analysed', () => {
    const inp = base(); inp.progress = [];
    expect(computeInsights(scopeAnalytics(inp)).avgProgress).toBeNull();
    expect(computeInsights(scopeAnalytics(base())).avgProgress).toBe(40);
  });
});

describe('trends', () => {
  it('tours with an unknown capture date are not put in the current week', () => {
    const s = scopeAnalytics(base());
    const b = buildIstWeekBuckets(NOW, 4);
    expect(tourTrend(s, b)).toEqual([0, 0, 0, 1]);
    expect(captureTrend(s, b)).toEqual([0, 0, 0, 1]);
  });
});

describe('breakdown and gaps', () => {
  it('builds project -> tower rows', () => {
    const rows = projectBreakdown(scopeAnalytics(base()));
    expect(rows).toHaveLength(1);
    expect(rows[0].floors).toBe(2);
    expect(rows[0].floorsCaptured).toBe(1);
    expect(rows[0].coverage).toBe(25); // f1 50%, f2 0%
    expect(rows[0].avgProgress).toBe(40);
    expect(rows[0].towers[0]).toMatchObject({ name: 'T1', floors: 2, floorsMapped: 1, analyzedFloors: 1 });
  });
  it('reports coverage gaps', () => {
    expect(coverageGaps(scopeAnalytics(base()))).toEqual({
      floorsWithoutPlan: 1, floorsWithPlanNoCapture: 0, floorsCapturedNotAnalysed: 0,
    });
  });
  it('orders recent captures newest first and skips undated ones', () => {
    const r = recentCaptures([
      { id: 'a', projectId: 'p', capturedAt: '2026-12-01T00:00:00Z' },
      { id: 'b', projectId: 'p' },
      { id: 'c', projectId: 'p', capturedAt: '2026-12-05T00:00:00Z' },
    ]);
    expect(r.map(x => x.id)).toEqual(['c', 'a']);
  });
});
