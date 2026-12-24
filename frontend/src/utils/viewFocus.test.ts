import { describe, expect, it } from 'vitest';
import { viewFocus } from './viewFocus';

describe('viewFocus', () => {
  it('faces the wall, floor or ceiling the analysis cites', () => {
    expect(viewFocus('wall_0')).toEqual({ yawDeg: 0, pitchDeg: 0 });
    expect(viewFocus('wall_180')).toEqual({ yawDeg: 180, pitchDeg: 0 });
    expect(viewFocus('wall_270')).toEqual({ yawDeg: 270, pitchDeg: 0 });
    expect(viewFocus('floor')?.pitchDeg).toBeLessThan(0);
    expect(viewFocus('ceiling')?.pitchDeg).toBeGreaterThan(0);
  });

  it('keeps the saved starting direction for anything else', () => {
    for (const v of [undefined, null, '', 'front', 'wall_x', 'wall_90_extra']) expect(viewFocus(v as string | undefined)).toBeNull();
  });
});
