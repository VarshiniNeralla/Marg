/** Shared flat/room options for predefined capture-point annotation. */
import { clubhouseRoomOptions } from './clubhouseRooms';

export const PREDEF_FLAT_OPTIONS = [
  'Flat 01',
  'Flat 02',
  'Flat 03',
  'Flat 04',
  'Common Area',
] as const;

/** Projects whose floors have more flats than the standard four (matched by project name). */
const FLATS_PER_FLOOR_BY_PROJECT: { match: RegExp; flats: number; clubhouse?: boolean }[] = [
  { match: /vipina/i, flats: 10 }, // My Home Vipina: 10 flats per floor
  { match: /apas/i, flats: 6, clubhouse: true }, // My Home Apas: 6 flats per floor, and a clubhouse with its own space list
];

/**
 * Organizations whose floors have more flats than the standard four, whatever the project is called. Matched on the
 * signed-in e-mail domain, which is what selects the tenant on the server.
 */
const FLATS_PER_FLOOR_BY_EMAIL_DOMAIN: { domain: string; flats: number; clubhouse?: boolean }[] = [
  { domain: 'kohinoorpune.com', flats: 8 }, // Kohinoor: 8 flats per floor
];

/** The area name for the clubhouse in the Flat / Area list. */
export const CLUBHOUSE_AREA = 'Clubhouse';

/** Flat choices for the "Label capture point" dialog of a project: Flat 01..N, Common Area, then Clubhouse where it has one. */
export function flatOptionsForProject(projectName?: string | null, userEmail?: string | null): string[] {
  const domain = (userEmail ?? '').trim().toLowerCase().split('@')[1];
  const rule =
    FLATS_PER_FLOOR_BY_PROJECT.find(r => r.match.test(projectName ?? ''))
    ?? FLATS_PER_FLOOR_BY_EMAIL_DOMAIN.find(r => r.domain === domain);
  if (!rule)return [...PREDEF_FLAT_OPTIONS];
  const flats = Array.from({ length: rule.flats }, (_, i) => `Flat ${String(i + 1).padStart(2, '0')}`);
  return [...flats, 'Common Area', ...(rule.clubhouse ? [CLUBHOUSE_AREA] : [])];
}

export const PREDEF_ROOM_OTHER = 'Others';

export const PREDEF_ROOM_OPTIONS_FLAT = [
  // Bedroom → Dress → Toilet sequence
  'Master Bedroom',
  'Dress (Master Bedroom)',
  'M. Toilet',
  'Bedroom-2',
  'Dress (Bedroom-2)',
  'Toilet-1',
  'Bedroom-3',
  'Dress (Bedroom-3)',
  'Toilet-2',
  'Bedroom-4',
  'Dress (Bedroom-4)',
  'Toilet-3',
  'Toilet-4',
  // Remaining spaces
  'Drawing',
  'Living / Dining',
  'Kitchen',
  'Utility',
  'Maid-01',
  'Maid-02',
  'Maid-03',
  'Maid-04',
  'Maid - Toilet',
  'Puja',
  'Store',
  'Sit Out',
  'Sit Out-1',
  'Sit Out-2',
  'Balcony',
  'Multi-Purpose',
  'PDR',
  'Handwash',
  'Dress',
  'Home Theatre',
  'PWD Room',
  'Room - 1',
  'Room - 2',
  'Room - 3',
  'Room - 4',
  'Toilet',
  PREDEF_ROOM_OTHER,
] as const;

export const PREDEF_ROOM_OPTIONS_COMMON = [
  'Corridor',
  'Entrance Lobby',
  'FCC',
  'Fire Lift',
  'Fire Shaft',
  'Landscape',
  'Lift Lobby',
  'Lobby',
  'Lounge',
  'Mini Party Hall',
  'Multipurpose',
  'Passage',
  'Reception',
  'Seating Area',
  'Service Lift',
  'Shaft',
  'Staircase',
  'Toilet',
  PREDEF_ROOM_OTHER,
] as const;

/** Room choices for a flat / area. `floorLabel` narrows the clubhouse list to the floor being labelled. */
export function roomOptionsForFlat(flatName: string, floorLabel?: string | null): string[] {
  if (flatName === 'Common Area') return [...PREDEF_ROOM_OPTIONS_COMMON];
  if (flatName === CLUBHOUSE_AREA) return [...clubhouseRoomOptions(floorLabel), PREDEF_ROOM_OTHER];
  return [...PREDEF_ROOM_OPTIONS_FLAT];
}

/** True when the stored room is a custom “Others” value (not in the roster). */
export function isCustomRoomName(flatName: string, roomName: string, floorLabel?: string | null): boolean {
  const options = roomOptionsForFlat(flatName, floorLabel).filter(r => r !== PREDEF_ROOM_OTHER);
  return Boolean(roomName) && !options.includes(roomName);
}
