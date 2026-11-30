import { describe, expect, it } from 'vitest';
import {
  areaFloorLabel, isAreaContainer, planClubhouse, planOtherAreas, planPodium, planTowerAreas, OTHER_BASE, TERRACE_NUMBER,
} from './nonTowerAreas';
import { floorRank } from './floorNaming';

describe('tower areas', () => {
  it('plans basements and the tower terrace, and no podium', () => {
    const plan = planTowerAreas({ basements: 2, terrace: true }, []);
    expect(plan.map(f => f.label)).toEqual(['Basement 2', 'Basement 1', 'Terrace']);
    expect(plan.map(f => f.number)).toEqual([-2, -1, TERRACE_NUMBER]);
  });

  it('skips what the tower already has, so running it twice adds nothing', () => {
    const first = planTowerAreas({ basements: 1, terrace: true }, [0, 1, 2]);
    expect(first.map(f => f.number)).toEqual([-1, TERRACE_NUMBER]);
    expect(planTowerAreas({ basements: 1, terrace: true }, [0, 1, 2, -1, TERRACE_NUMBER])).toEqual([]);
  });

  it('cleans odd input', () => {
    expect(planTowerAreas({ basements: -3, terrace: false }, [])).toEqual([]);
    expect(planTowerAreas({ basements: 99, terrace: false }, [])).toHaveLength(10);
  });
});

describe('podium', () => {
  it('has its own levels and an optional podium terrace', () => {
    const plan = planPodium({ levels: 2, terrace: true }, []);
    expect(plan.map(f => f.label)).toEqual(['Podium 1', 'Podium 2', 'Podium Terrace']);
    expect(plan.map(f => f.number)).toEqual([101, 102, TERRACE_NUMBER]);
  });

  it('adds only the missing levels and leaves the terrace out when off', () => {
    expect(planPodium({ levels: 3, terrace: false }, [101]).map(f => f.label)).toEqual(['Podium 2', 'Podium 3']);
    expect(planPodium({ levels: Number.NaN, terrace: false }, [])).toEqual([]);
  });
});

describe('clubhouse', () => {
  it('has its own floors and a terrace separate from the towers', () => {
    const plan = planClubhouse({ basements: 1, ground: true, above: 2, terrace: true }, []);
    expect(plan.map(f => f.label)).toEqual([
      'Clubhouse Basement 1', 'Clubhouse Ground Floor', 'Clubhouse Floor 1', 'Clubhouse Floor 2', 'Clubhouse Terrace',
    ]);
    expect(plan.find(f => f.label === 'Clubhouse Terrace')?.number).toBe(TERRACE_NUMBER);
  });

  it('leaves the terrace out when switched off', () => {
    expect(planClubhouse({ basements: 0, ground: true, above: 0, terrace: false }, []).map(f => f.label)).toEqual(['Clubhouse Ground Floor']);
  });
});

describe('other areas', () => {
  it('numbers named areas from their own range and drops blanks and repeats', () => {
    const plan = planOtherAreas(['Gym', ' ', 'gym', 'Swimming   pool'], []);
    expect(plan).toEqual([{ number: OTHER_BASE, label: 'Gym' }, { number: OTHER_BASE + 1, label: 'Swimming pool' }]);
  });

  it('continues after existing areas and skips ones already there', () => {
    const plan = planOtherAreas(['Gym', 'STP'], [{ number: OTHER_BASE, label: 'Gym' }]);
    expect(plan).toEqual([{ number: OTHER_BASE + 1, label: 'STP' }]);
  });
});

describe('naming and ordering', () => {
  it('labels the reserved ranges', () => {
    expect(areaFloorLabel(TERRACE_NUMBER)).toBe('Terrace');
    expect(areaFloorLabel(103)).toBe('Podium 3');
    expect(areaFloorLabel(-1)).toBe('Basement 1');
    expect(areaFloorLabel(7)).toBe('Floor 7');
  });

  it('sorts terrace after the top floor and podium after the ground floor', () => {
    expect(floorRank('Terrace')).toBeGreaterThan(floorRank('Floor 44'));
    expect(floorRank('Podium 1')).toBeGreaterThan(floorRank('Floor 44'));
    expect(floorRank('Podium 1')).toBeLessThan(floorRank('Terrace'));
    expect(floorRank('Clubhouse Terrace')).toBe(floorRank('Terrace'));
  });

  it('recognises the area containers', () => {
    expect(isAreaContainer({ areaKind: 'clubhouse' })).toBe(true);
    expect(isAreaContainer({ areaKind: 'common' })).toBe(true);
    expect(isAreaContainer({ areaKind: 'podium' })).toBe(true);
    expect(isAreaContainer({})).toBe(false);
  });
});
