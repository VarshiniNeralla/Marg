/**
 * What must survive a closed browser when the workspace is too large to keep a copy of.
 *
 * Browser storage holds about 5 MB. Trying to write tens of thousands of records there froze the page for over half a
 * second after every change and then failed, which also threw away the copy that mattered: points and photos that had
 * not reached the server yet. A large workspace therefore keeps only the lists plus exactly that unsent work.
 */
import type { WfCapturePin, WorkflowDataState } from './workflowStore';
import { isUnconfirmedCapturedPin, isUnconfirmedPlacedPin } from './pinSync';
import { pendingUploadPins } from './pendingUploadRegistry';
import { isCreatePending } from './writeQueue';

/** Above this many rooms + captures + points a full copy cannot fit in browser storage. */
export const FULL_COPY_LIMIT = 6000;

export function isUnsyncedPin(p: WfCapturePin): boolean {
  return isUnconfirmedPlacedPin(p) || isUnconfirmedCapturedPin(p) || pendingUploadPins().has(p.id)
    || isCreatePending('createCapturePin', p.id);
}

export function keepForNextVisit(s: WorkflowDataState, limit = FULL_COPY_LIMIT): WorkflowDataState {
  if (s.rooms.length + s.captures.length + s.capturePins.length <= limit) return s;
  const capturePins = s.capturePins.filter(isUnsyncedPin);
  const captureIds = new Set(capturePins.flatMap(p => p.captureIds));
  const captures = s.captures.filter(c => captureIds.has(c.id) || isCreatePending('createCapture', c.id));
  const roomIds = new Set([...capturePins.map(p => p.roomId), ...captures.map(c => c.roomId)]);
  const planIds = new Set(capturePins.map(p => p.floorPlanId));
  return {
    ...s,
    capturePins,
    captures,
    rooms: s.rooms.filter(r => roomIds.has(r.id) || isCreatePending('createRoom', r.id)),
    floorPlans: s.floorPlans.filter(fp => planIds.has(fp.id) || isCreatePending('createFloorPlan', fp.id)),
    tours: s.tours.map(t => (t.steps?.length && !isCreatePending('createTour', t.id)
      ? { ...t, steps: undefined, panoramaUrls: undefined } as typeof t : t)),
  };
}
