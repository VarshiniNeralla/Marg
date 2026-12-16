import { describe, expect, it } from 'vitest';
import { isFloorPublishedUpToDate } from './publishedFloors';

const step = (pinId: string, captureId: string) => ({ pinId, captureId, sequenceNumber: 1, label: pinId, panoramaUrl: 'u' });
const tour = (steps: ReturnType<typeof step>[], status = 'published') => ({ status, steps }) as never;
const live = (...ids: string[]) => new Set(ids);

describe('isFloorPublishedUpToDate', () => {
  it('is ticked when every captured point is already a stop in the published tour', () => {
    const pins = [{ id: 'p1', captureIds: ['c1'] }, { id: 'p2', captureIds: ['c2'] }];
    expect(isFloorPublishedUpToDate(tour([step('p1', 'c1'), step('p2', 'c2')]), pins, live('c1', 'c2'))).toBe(true);
  });

  it('is plain when the floor was never published', () => {
    expect(isFloorPublishedUpToDate(undefined, [{ id: 'p1', captureIds: ['c1'] }], live('c1'))).toBe(false);
    expect(isFloorPublishedUpToDate(tour([step('p1', 'c1')], 'draft'), [{ id: 'p1', captureIds: ['c1'] }], live('c1'))).toBe(false);
  });

  it('loses the tick when a new point is captured after publishing', () => {
    const pins = [{ id: 'p1', captureIds: ['c1'] }, { id: 'p2', captureIds: ['c2'] }];
    expect(isFloorPublishedUpToDate(tour([step('p1', 'c1')]), pins, live('c1', 'c2'))).toBe(false);
  });

  it('loses the tick when an already published point is captured again', () => {
    const pins = [{ id: 'p1', captureIds: ['c1', 'c9'] }];
    expect(isFloorPublishedUpToDate(tour([step('p1', 'c1')]), pins, live('c1', 'c9'))).toBe(false);
  });

  it('keeps the tick when the newest capture is the one the stop shows', () => {
    const pins = [{ id: 'p1', captureIds: ['c0', 'c1'] }];
    expect(isFloorPublishedUpToDate(tour([step('p1', 'c1')]), pins, live('c0', 'c1'))).toBe(true);
  });

  it('ignores points with no live capture, such as deleted photos', () => {
    const pins = [{ id: 'p1', captureIds: ['c1'] }, { id: 'p2', captureIds: ['gone'] }, { id: 'p3', captureIds: [] }];
    expect(isFloorPublishedUpToDate(tour([step('p1', 'c1')]), pins, live('c1'))).toBe(true);
  });

  it('counts a capture that is still stitching as a new upload', () => {
    // it is live in the store but has no stop yet, because publishing skips unfinished panoramas
    const pins = [{ id: 'p1', captureIds: ['c1'] }, { id: 'p2', captureIds: ['c2'] }];
    expect(isFloorPublishedUpToDate(tour([step('p1', 'c1')]), pins, live('c1', 'c2'))).toBe(false);
  });
});
