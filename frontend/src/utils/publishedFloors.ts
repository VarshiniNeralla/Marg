import type { MockTour, TourStep } from '@/data/mockData';

/** The parts of a capture pin this check needs. */
export interface PinLike {
  id: string;
  captureIds: readonly string[];
}

/**
 * True when a floor has been published as a walkthrough and nothing new has been uploaded since.
 *
 * "Nothing new" means every point that has a live capture already has its stop in the published tour,
 * and no point has a newer capture than the one its stop shows. Photos still stitching count as new
 * uploads too: they belong in the tour once ready, so the floor is not finished yet.
 */
export function isFloorPublishedUpToDate(
  tour: Pick<MockTour, 'status'> & { steps?: readonly TourStep[] } | null | undefined,
  pins: readonly PinLike[],
  liveCaptureIds: ReadonlySet<string>,
): boolean {
  if (!tour || tour.status !== 'published') return false;
  const stopByPin = new Map<string, string>();
  for (const s of tour.steps ?? []) stopByPin.set(s.pinId, s.captureId);

  for (const pin of pins) {
    const live = pin.captureIds.filter(id => liveCaptureIds.has(id));
    if (live.length === 0) continue; // nothing uploaded at this point
    const shown = stopByPin.get(pin.id);
    if (shown === undefined) return false; // a new point with no stop yet
    const at = live.indexOf(shown);
    if (at !== -1 && at < live.length - 1) return false; // re-captured since it was published
  }
  return true;
}
