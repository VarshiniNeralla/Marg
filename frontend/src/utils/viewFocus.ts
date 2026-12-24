/**
 * Where to look for a view name the analysis cites ("wall_180", "floor", "ceiling"). The analysis renders each view from the
 * flat panorama image (yaw 0 = the middle of the image, positive turns right), which is the sphere viewer's own convention.
 * null for anything else, so the viewer keeps the capture's saved starting direction.
 */
export function viewFocus(view?: string | null): { yawDeg: number; pitchDeg: number } | null {
  const m = /^wall_(\d{1,3})$/.exec(view ?? '');
  if (m) return { yawDeg: Number(m[1]) % 360, pitchDeg: 0 };
  if (view === 'floor') return { yawDeg: 0, pitchDeg: -55 };
  if (view === 'ceiling') return { yawDeg: 0, pitchDeg: 55 };
  return null;
}
