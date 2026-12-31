import { describe, expect, it } from 'vitest';
import { nextRotation, rotatedSize, toPlanPoint, toViewPoint, type PlanRotation } from './planRotation';

const size = { w: 200, h: 100 };
const turns: PlanRotation[] = [0, 90, 180, 270];

describe('planRotation', () => {
  it('turns the drawing clockwise', () => {
    const topLeft = { x: 0, y: 0 };
    expect(toViewPoint(topLeft, size, 90)).toEqual({ x: 100, y: 0 });     // top right
    expect(toViewPoint(topLeft, size, 180)).toEqual({ x: 200, y: 100 });  // bottom right
    expect(toViewPoint(topLeft, size, 270)).toEqual({ x: 0, y: 200 });    // bottom left
  });

  it('a tap maps back to the same drawing position at every turn, inside the turned page', () => {
    const p = { x: 30, y: 70 };
    for (const r of turns) {
      const v = toViewPoint(p, size, r);
      const box = rotatedSize(size, r);
      expect(v.x >= 0 && v.x <= box.w && v.y >= 0 && v.y <= box.h).toBe(true);
      expect(toPlanPoint(v, size, r)).toEqual(p);
    }
  });

  it('comes back to upright after four turns', () => {
    expect(turns.map(nextRotation)).toEqual([90, 180, 270, 0]);
  });
});
