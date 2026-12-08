import type { MockTour } from '@/data/mockData';

export interface TourCaptureOwnership {
  /** Stops in the tour that carry a photo. */
  total: number;
  /** Of those, photos that were uploaded under THIS tour's tower and floor. */
  fromThisFloor: number;
  /** Photos that are stored under another tower/floor (they were linked to this floor's points by mistake). */
  fromOtherFloors: number;
}

type CaptureLocation = { id: string; towerId?: string; floorLabel?: string };

/**
 * How many of a tour's photos really belong to the tour's own floor.
 *
 * The Virtual Tours count comes from the points on the floor plan, while the Capture Gallery files every photo under
 * the floor it was uploaded to. When a point is linked to a photo from another floor (the capture-id collision), the
 * two screens disagree: the tour says 112 captures and the gallery shows 1. This makes that visible per tour.
 *
 * Photos that are not loaded on this device, or that have no tower/floor recorded, are not counted as wrong.
 */
export function tourCaptureOwnership(
  tour: Pick<MockTour, 'towerId' | 'floorLabel' | 'steps'>,
  capturesById: Map<string, CaptureLocation>,
): TourCaptureOwnership {
  let total = 0;
  let fromThisFloor = 0;
  let fromOtherFloors = 0;
  for (const step of tour.steps ?? []) {
    if (!step.captureId) continue;
    total += 1;
    const cap = capturesById.get(step.captureId);
    if (!cap || !cap.towerId || !cap.floorLabel) {
      fromThisFloor += 1;   // unknown: do not accuse
      continue;
    }
    if (cap.towerId === tour.towerId && cap.floorLabel === tour.floorLabel) fromThisFloor += 1;
    else fromOtherFloors += 1;
  }
  return { total, fromThisFloor, fromOtherFloors };
}
