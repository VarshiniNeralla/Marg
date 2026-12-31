/**
 * Turning a floor plan on screen, clockwise in quarter turns.
 *
 * Only the picture turns. Capture points are always stored in the drawing's own (unrotated) coordinates, so
 * rotating never moves or rewrites a point. The choice is remembered per floor plan on this device.
 */
export type PlanRotation = 0 | 90 | 180 | 270;

interface Point { x: number; y: number }
interface Size { w: number; h: number }

export function nextRotation(r: PlanRotation): PlanRotation {
  return ((r + 90) % 360) as PlanRotation;
}

/** Width and height of the plan as it appears on screen. */
export function rotatedSize(size: Size, r: PlanRotation): Size {
  return r === 90 || r === 270 ? { w: size.h, h: size.w } : size;
}

/** Drawing position -> on-screen (rotated) position. */
export function toViewPoint(p: Point, size: Size, r: PlanRotation): Point {
  if (r === 90) return { x: size.h - p.y, y: p.x };
  if (r === 180) return { x: size.w - p.x, y: size.h - p.y };
  if (r === 270) return { x: p.y, y: size.w - p.x };
  return p;
}

/** On-screen (rotated) position -> drawing position. */
export function toPlanPoint(v: Point, size: Size, r: PlanRotation): Point {
  if (r === 90) return { x: v.y, y: size.h - v.x };
  if (r === 180) return { x: size.w - v.x, y: size.h - v.y };
  if (r === 270) return { x: size.w - v.y, y: v.x };
  return v;
}

/** SVG transform that draws drawing coordinates rotated, still starting at 0,0. */
export function svgRotation(size: Size, r: PlanRotation): string | undefined {
  if (r === 90) return `translate(${size.h} 0) rotate(90)`;
  if (r === 180) return `translate(${size.w} ${size.h}) rotate(180)`;
  if (r === 270) return `translate(0 ${size.w}) rotate(270)`;
  return undefined;
}

const key = (floorPlanId: string) => `sv-plan-rotation:${floorPlanId}`;

export function loadPlanRotation(floorPlanId?: string | null): PlanRotation {
  if (!floorPlanId) return 0;
  try {
    const n = Number(localStorage.getItem(key(floorPlanId)));
    return n === 90 || n === 180 || n === 270 ? n : 0;
  } catch {
    return 0;
  }
}

export function savePlanRotation(floorPlanId: string, r: PlanRotation): void {
  try {
    localStorage.setItem(key(floorPlanId), String(r));
  } catch {
    /* private mode or full storage: the rotation just is not remembered */
  }
}
