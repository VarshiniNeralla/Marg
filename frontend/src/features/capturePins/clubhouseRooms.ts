/**
 * My Home Apas clubhouse: the spaces on each clubhouse floor, as supplied in my_home_apas_clubhouse_rooms.csv.
 * Columns: Floor, Category, Room Name, Parent Space, Quantity.
 * A row with Quantity 2 becomes two entries (Room-1, Room-2); a row with a Parent Space reads "Parent / Name".
 */
const CLUBHOUSE_CSV = `Floor,Category,Room Name,Parent Space,Quantity
Ground Floor,Main Space,Super Market,,1
Ground Floor,Main Space,ECC Room,,1
Ground Floor,Main Space,Entrance Lobby,,1
Ground Floor,Main Space,Reading Room,,1
Ground Floor,Main Space,Pharmacy,,1
Ground Floor,Main Space,Cafe,,1
Ground Floor,Main Space,Multi-Purpose Hall-1,,1
Ground Floor,Sub-Space,Buffet,Multi-Purpose Hall-1,1
Ground Floor,Main Space,Room,Multi-Purpose Hall-1,2
Ground Floor,Main Space,Outdoor Deck,,1
Ground Floor,Toilets & Wash Areas,PH Toilet,,1
Ground Floor,Toilets & Wash Areas,Male Toilets,,1
Ground Floor,Toilets & Wash Areas,Female Toilets,,1
Ground Floor,Toilets & Wash Areas,Hand Wash,,1
Ground Floor,Toilets & Wash Areas,F. Toilet,,1
Ground Floor,Toilets & Wash Areas,M. Toilet,,1
Ground Floor,Toilets & Wash Areas,Comm. Toilet,,1
Ground Floor,Toilets & Wash Areas,Toilet,Central Staircase,1
Ground Floor,Circulation & Services,Lift Lobby,,1
Ground Floor,Circulation & Services,S. Lift-1,,1
Ground Floor,Circulation & Services,S. Lift-2,,1
Ground Floor,Circulation & Services,P. Lift,,2
Ground Floor,Circulation & Services,Lobby,,1
Ground Floor,Circulation & Services,Electrical,,1
Ground Floor,Circulation & Services,Corridor,,1
Ground Floor,Circulation & Services,Passage,,2
First Floor,Main Space,Health Center,,1
First Floor,Sub-Space,Treatment Room / Dental,Health Center,1
First Floor,Sub-Space,OPG Room,Health Center,1
First Floor,Sub-Space,Sterilization Room,Health Center,1
First Floor,Sub-Space,Room-01,Health Center,1
First Floor,Sub-Space,Room-02,Health Center,1
First Floor,Sub-Space,Room-03,Health Center,1
First Floor,Sub-Space,Dr. Room,Health Center,1
First Floor,Sub-Space,Physio,Health Center,1
First Floor,Sub-Space,Toilet,Health Center,1
First Floor,Sub-Space,Passage,Health Center,1
First Floor,Sub-Space,Yashoda,Health Center,1
First Floor,Main Space,Creche,,1
First Floor,Sub-Space,Activity Area,Creche,1
First Floor,Sub-Space,Waiting Area,Creche,1
First Floor,Sub-Space,Principal Room,Creche,1
First Floor,Sub-Space,Class Room-01,Creche,1
First Floor,Retail,Shop 1,,1
First Floor,Retail,Shop 2,,1
First Floor,Retail,Shop 3,,1
First Floor,Main Space,Multi-Purpose Hall-2,,1
First Floor,Sub-Space,Stage,Multi-Purpose Hall-2,1
First Floor,Main Space,Room,Multi-Purpose Hall-2,2
First Floor,Main Space,Outdoor Deck,,1
First Floor,Cutout / Below,Entrance Lobby Below,,1
First Floor,Toilets & Wash Areas,PH Toilet,,1
First Floor,Toilets & Wash Areas,Male Toilets,,1
First Floor,Toilets & Wash Areas,Female Toilets,,1
First Floor,Toilets & Wash Areas,Hand Wash,,1
First Floor,Toilets & Wash Areas,F. Toilet,,1
First Floor,Toilets & Wash Areas,M. Toilet,,1
First Floor,Toilets & Wash Areas,Comm. Toilet,,1
First Floor,Circulation & Services,Space for Services,,1
First Floor,Circulation & Services,ODU,,1
First Floor,Circulation & Services,Lift Lobby,,1
First Floor,Circulation & Services,S. Lift-1,,1
First Floor,Circulation & Services,S. Lift-2,,1
First Floor,Circulation & Services,P. Lift,,2
First Floor,Circulation & Services,Lobby,,1
First Floor,Circulation & Services,Electrical,,1
First Floor,Circulation & Services,Corridor,,2
First Floor,Circulation & Services,Passage,,1
First Floor,Circulation & Services,Staircase,,1
Second Floor,Main Space,Aerobics,,1
Second Floor,Main Space,Spa & Saloon,,1
Second Floor,Sub-Space,Women's Styling Zone,Spa & Saloon,1
Second Floor,Sub-Space,Men's Styling Zone,Spa & Saloon,1
Second Floor,Sub-Space,Waiting Area,Spa & Saloon,1
Second Floor,Sub-Space,Spa Room,Spa & Saloon,2
Second Floor,Sub-Space,Sauna Room,Spa & Saloon,1
Second Floor,Sub-Space,Storage,Spa & Saloon,1
Second Floor,Sub-Space,Toilet,Spa & Saloon,2
Second Floor,Sub-Space,Pantry,Spa & Saloon,1
Second Floor,Main Space,Bank,,1
Second Floor,Main Space,Strong Room,,1
Second Floor,Main Space,Indoor Games,,1
Second Floor,Main Space,Yoga,,1
Second Floor,Main Space,Gym,,1
Second Floor,Sub-Space,Reception,Gym,1
Second Floor,Sub-Space,Free Weights Area,Gym,1
Second Floor,Sub-Space,Track,Gym,1
Second Floor,Sub-Space,Strength Area,Gym,1
Second Floor,Main Space,Locker Room,,1
Second Floor,Toilets & Wash Areas,Toilet (F),,1
Second Floor,Toilets & Wash Areas,Toilet (M),,1
Second Floor,Toilets & Wash Areas,F. Toilet,,1
Second Floor,Toilets & Wash Areas,M. Toilet,,1
Second Floor,Toilets & Wash Areas,Comm. Toilet,,1
Second Floor,Circulation & Services,Space for Services,,1
Second Floor,Circulation & Services,Lift Lobby,,1
Second Floor,Circulation & Services,S. Lift-1,,1
Second Floor,Circulation & Services,S. Lift-2,,1
Second Floor,Circulation & Services,P. Lift,,2
Second Floor,Circulation & Services,Lobby,,1
Second Floor,Circulation & Services,Electrical,,1
Second Floor,Circulation & Services,Corridor,,1
Third Floor,Guest Rooms,Room-1,,1
Third Floor,Toilets & Wash Areas,Toilet,Room-1,1
Third Floor,Guest Rooms,Room-2,,1
Third Floor,Toilets & Wash Areas,Toilet,Room-2,1
Third Floor,Guest Rooms,Room-3,,1
Third Floor,Toilets & Wash Areas,Toilet,Room-3,1
Third Floor,Guest Rooms,Room-4,,1
Third Floor,Toilets & Wash Areas,Toilet,Room-4,1
Third Floor,Guest Rooms,Room-5,,1
Third Floor,Toilets & Wash Areas,Toilet,Room-5,1
Third Floor,Main Space,Indoor Badminton Courts,,1
Third Floor,Main Space,Squash,,1
Third Floor,Main Space,Open Terrace,,1
Third Floor,Main Space,Store Room,,2
Third Floor,Circulation & Services,AHU,,1
Third Floor,Toilets & Wash Areas,F. Toilet,,1
Third Floor,Toilets & Wash Areas,M. Toilet,,1
Third Floor,Toilets & Wash Areas,Comm. Toilet,,1
Third Floor,Circulation & Services,Lift Lobby,,1
Third Floor,Circulation & Services,S. Lift-1,,1
Third Floor,Circulation & Services,S. Lift-2,,1
Third Floor,Circulation & Services,P. Lift,,2
Third Floor,Circulation & Services,Lobby,,1
Third Floor,Circulation & Services,Electrical,,1
Third Floor,Circulation & Services,Corridor,,1
Fourth Floor,Guest Rooms,Room-1,,1
Fourth Floor,Toilets & Wash Areas,Toilet,Room-1,1
Fourth Floor,Guest Rooms,Room-2,,1
Fourth Floor,Toilets & Wash Areas,Toilet,Room-2,1
Fourth Floor,Guest Rooms,Room-3,,1
Fourth Floor,Toilets & Wash Areas,Toilet,Room-3,1
Fourth Floor,Guest Rooms,Room-4,,1
Fourth Floor,Toilets & Wash Areas,Toilet,Room-4,1
Fourth Floor,Guest Rooms,Room-5,,1
Fourth Floor,Toilets & Wash Areas,Toilet,Room-5,1
Fourth Floor,Main Space,Open Terrace,,1
Fourth Floor,Circulation & Services,AHU,,1
Fourth Floor,Main Space,Store,,1
Fourth Floor,Cutout / Below,Indoor Badminton Courts Below,,1
Fourth Floor,Cutout / Below,Squash Below,,1
Fourth Floor,Circulation & Services,Lift Lobby,,1
Fourth Floor,Circulation & Services,S. Lift-1,,1
Fourth Floor,Circulation & Services,P. Lift,,2
Fourth Floor,Circulation & Services,Electrical,,1
Fourth Floor,Circulation & Services,Corridor,,2
Fifth Floor,Guest Rooms,Room-1,,1
Fifth Floor,Toilets & Wash Areas,Toilet,Room-1,1
Fifth Floor,Guest Rooms,Room-2,,1
Fifth Floor,Toilets & Wash Areas,Toilet,Room-2,1
Fifth Floor,Guest Rooms,Room-3,,1
Fifth Floor,Toilets & Wash Areas,Toilet,Room-3,1
Fifth Floor,Guest Rooms,Room-4,,1
Fifth Floor,Toilets & Wash Areas,Toilet,Room-4,1
Fifth Floor,Guest Rooms,Room-5,,1
Fifth Floor,Toilets & Wash Areas,Toilet,Room-5,1
Fifth Floor,Main Space,Open Terrace,,1
Fifth Floor,Main Space,Store,,1
Fifth Floor,Cutout / Below,Indoor Badminton Courts Below,,1
Fifth Floor,Cutout / Below,Open Terrace Below,,1
Fifth Floor,Circulation & Services,Lift Lobby,,1
Fifth Floor,Circulation & Services,S. Lift-1,,1
Fifth Floor,Circulation & Services,P. Lift,,2
Fifth Floor,Circulation & Services,Electrical,,1
Fifth Floor,Circulation & Services,Corridor,,2
Fifth Floor,Circulation & Services,Staircase,,2`;

const FLOOR_NAMES = ['Ground Floor', 'First Floor', 'Second Floor', 'Third Floor', 'Fourth Floor', 'Fifth Floor'] as const;
export const CLUBHOUSE_FLOOR_NAMES: readonly string[] = FLOOR_NAMES;

/** Each CSV row as entries: Quantity 2 becomes "-1" / "-2" (unless the name already ends in a number). */
function parse(csv: string): Record<string, string[]> {
  const byFloor: Record<string, string[]> = {};
  for (const line of csv.split('\n').slice(1)) {
    const [floor, , name, parent, qty] = line.split(',');
    if (!floor || !name) continue;
    const n = Math.max(1, Number(qty) || 1);
    const base = parent ? `${parent} / ${name}` : name;
    const list = (byFloor[floor] ??= []);
    for (let i = 1; i <= n; i++) {
      const label = n === 1 ? base : `${base}-${i}`;
      if (!list.includes(label)) list.push(label);
    }
  }
  return byFloor;
}

const ROOMS_BY_FLOOR = parse(CLUBHOUSE_CSV);

/**
 * Which clubhouse floor a floor name refers to, as an index into CLUBHOUSE_FLOOR_NAMES, or null.
 * Reads "Clubhouse Ground Floor", "Clubhouse Floor 3", "First Floor", "Floor 2" and "Ground Floor".
 */
export function clubhouseFloorIndex(label?: string | null): number | null {
  const s = (label ?? '').toLowerCase();
  if (!s.trim()) return null;
  if (/\bground\b|\bgf\b/.test(s)) return 0;
  const words = ['first', 'second', 'third', 'fourth', 'fifth'];
  const w = words.findIndex(x => new RegExp(`\\b${x}\\b`).test(s));
  if (w >= 0) return w + 1;
  const m = /floor\s*(\d+)/.exec(s);
  if (m) {
    const n = Number(m[1]);
    return n >= 1 && n <= 5 ? n : null;
  }
  return null;
}

/**
 * Clubhouse spaces to pick from. For a known clubhouse floor, that floor's spaces. Otherwise every floor's spaces,
 * each tagged with its floor so the same name on two floors stays distinct.
 */
export function clubhouseRoomOptions(floorLabel?: string | null): string[] {
  const idx = clubhouseFloorIndex(floorLabel);
  if (idx !== null) return [...(ROOMS_BY_FLOOR[FLOOR_NAMES[idx]] ?? [])];
  return FLOOR_NAMES.flatMap(f => (ROOMS_BY_FLOOR[f] ?? []).map(r => `${f}: ${r}`));
}
