import { describe, expect, it } from 'vitest';
import { CLUBHOUSE_FLOOR_NAMES, clubhouseFloorIndex, clubhouseRoomOptions } from './clubhouseRooms';
import { PREDEF_ROOM_OPTIONS_COMMON, PREDEF_ROOM_OTHER, isCustomRoomName, roomOptionsForFlat } from './predefRoomOptions';

describe('common areas', () => {
  it('offers a Mini Party Hall', () => {
    expect(PREDEF_ROOM_OPTIONS_COMMON).toContain('Mini Party Hall');
    expect(roomOptionsForFlat('Common Area')).toContain('Mini Party Hall');
  });
});

describe('clubhouseFloorIndex', () => {
  it('reads the floor from a clubhouse or plain floor name', () => {
    expect(clubhouseFloorIndex('Clubhouse Ground Floor')).toBe(0);
    expect(clubhouseFloorIndex('Ground Floor')).toBe(0);
    expect(clubhouseFloorIndex('Clubhouse Floor 3')).toBe(3);
    expect(clubhouseFloorIndex('Fifth Floor')).toBe(5);
    expect(clubhouseFloorIndex('Clubhouse Terrace')).toBeNull();
    expect(clubhouseFloorIndex('Floor 9')).toBeNull();
    expect(clubhouseFloorIndex(undefined)).toBeNull();
  });
});

describe('clubhouse rooms', () => {
  it('lists the spaces of the floor being labelled', () => {
    const ground = clubhouseRoomOptions('Clubhouse Ground Floor');
    expect(ground).toContain('Cafe');
    expect(ground).toContain('Multi-Purpose Hall-1 / Buffet');
    expect(ground).not.toContain('Gym');
    expect(clubhouseRoomOptions('Clubhouse Floor 2')).toContain('Gym');
  });

  it('turns a quantity of 2 into two numbered entries', () => {
    const ground = clubhouseRoomOptions('Clubhouse Ground Floor');
    expect(ground).toContain('P. Lift-1');
    expect(ground).toContain('P. Lift-2');
    expect(ground).toContain('Multi-Purpose Hall-1 / Room-2');
    expect(ground).not.toContain('P. Lift');
  });

  it('keeps names that repeat under different parents distinct', () => {
    const first = clubhouseRoomOptions('Clubhouse Floor 1');
    expect(first).toContain('Health Center / Toilet');
    expect(first).toContain('Health Center / Passage');
    expect(first).toContain('Passage');
    expect(new Set(first).size).toBe(first.length);
  });

  it('tags every floor when the floor is not a clubhouse floor', () => {
    const all = clubhouseRoomOptions('Clubhouse Terrace');
    expect(all).toContain('Ground Floor: Cafe');
    expect(all).toContain('Second Floor: Gym');
    expect(new Set(all).size).toBe(all.length);
    expect(CLUBHOUSE_FLOOR_NAMES).toHaveLength(6);
  });

  it('is what the Clubhouse area offers, with Others at the end', () => {
    const opts = roomOptionsForFlat('Clubhouse', 'Clubhouse Floor 1');
    expect(opts).toContain('Creche / Activity Area');
    expect(opts[opts.length - 1]).toBe(PREDEF_ROOM_OTHER);
    expect(isCustomRoomName('Clubhouse', 'Cafe', 'Clubhouse Ground Floor')).toBe(false);
    expect(isCustomRoomName('Clubhouse', 'Library', 'Clubhouse Ground Floor')).toBe(true);
  });
});
