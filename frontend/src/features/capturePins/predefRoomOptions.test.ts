import { describe, expect, it } from 'vitest';
import { PREDEF_FLAT_OPTIONS, flatOptionsForProject, roomOptionsForFlat } from './predefRoomOptions';

describe('flatOptionsForProject', () => {
  it('keeps the standard 4 flats + Common Area for every other project', () => {
    for (const name of ['My Home Udyan', 'My Home Grava', 'Project A', '', undefined, null]) {
      expect(flatOptionsForProject(name)).toEqual([...PREDEF_FLAT_OPTIONS]);
    }
  });

  it('gives My Home Vipina 10 flats then Common Area', () => {
    const opts = flatOptionsForProject('My Home Vipina');
    expect(opts).toEqual([
      'Flat 01', 'Flat 02', 'Flat 03', 'Flat 04', 'Flat 05',
      'Flat 06', 'Flat 07', 'Flat 08', 'Flat 09', 'Flat 10', 'Common Area',
    ]);
    expect(flatOptionsForProject('my home vipina  ')).toEqual(opts);   // case/spacing tolerant
  });

  it('gives My Home Apas 6 flats, Common Area, then Clubhouse', () => {
    expect(flatOptionsForProject('My Home Apas')).toEqual([
      'Flat 01', 'Flat 02', 'Flat 03', 'Flat 04', 'Flat 05', 'Flat 06', 'Common Area', 'Clubhouse',
    ]);
    expect(flatOptionsForProject('My Home Vipina')).not.toContain('Clubhouse');
  });

  it('offers Flat 01 to 08 to Kohinoor users only', () => {
    expect(flatOptionsForProject('Kohinoor Project', 'Admin@KohinoorPune.com')).toEqual([
      'Flat 01', 'Flat 02', 'Flat 03', 'Flat 04', 'Flat 05', 'Flat 06', 'Flat 07', 'Flat 08', 'Common Area',
    ]);
    for (const email of ['a@myhomeconstructions.com', 'a@kohinoorpune.com.evil.com', '', undefined]) {
      expect(flatOptionsForProject('Kohinoor Project', email)).toEqual([...PREDEF_FLAT_OPTIONS]);
    }
  });

  it('every Vipina flat offers the normal flat room list and Common Area keeps its own', () => {
    expect(roomOptionsForFlat('Flat 10')).toEqual(roomOptionsForFlat('Flat 01'));
    expect(roomOptionsForFlat('Common Area')).not.toEqual(roomOptionsForFlat('Flat 01'));
  });
});

describe('room names added for annotation', () => {
  it('are offered in flats and common areas, once each, with Others still last', () => {
    const flat = roomOptionsForFlat('Flat 01');
    const common = roomOptionsForFlat('Common Area');
    expect(flat).toEqual(expect.arrayContaining(['Home Theatre', 'PWD Room', 'Room - 1', 'Room - 2', 'Room - 3', 'Room - 4', 'Toilet']));
    expect(common).toEqual(expect.arrayContaining(['Multipurpose', 'Reception', 'Lounge', 'FCC', 'Seating Area', 'Landscape', 'Toilet']));
    for (const list of [flat, common]) {
      expect(new Set(list).size).toBe(list.length);
      expect(list[list.length - 1]).toBe('Others');
    }
  });
});
