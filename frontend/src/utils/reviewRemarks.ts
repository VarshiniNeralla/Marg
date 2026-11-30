import type { RemarkStatus, ReviewRemark } from '@/services/reviewNoteService';

export const REMARKS_PAGE_SIZE = 10;

export const STATUS_OPTIONS: { value: RemarkStatus; label: string }[] = [
  { value: 'open', label: 'Still to do' },
  { value: 'resolved', label: 'Done' },
  { value: 'all', label: 'All remarks' },
];

/** Opens the tour on the exact photo, with this remark selected so its marking is shown. */
export function remarkPath(note: Pick<ReviewRemark, 'captureId' | 'id'> & { tour: { id: string } }): string {
  const q = new URLSearchParams({ capture: note.captureId, note: note.id });
  return `/tours/${encodeURIComponent(note.tour.id)}?${q.toString()}`;
}

/** "Apas · Tower 1 · Floor 3", skipping whatever is missing. */
export function remarkPlace(tour: ReviewRemark['tour']): string {
  return [tour.projectName, tour.towerName, tour.floorLabel].filter(Boolean).join(' · ');
}

/** "2 marks on the photo" for a drawn remark, '' for a plain comment. */
export function markText(shapeCount: number): string {
  if (shapeCount <= 0) return '';
  return `${shapeCount} ${shapeCount === 1 ? 'mark' : 'marks'} on the photo`;
}

/** The distinct colours used in a drawing, in order, so the list can show a hint of what was drawn. */
export function markColors(note: Pick<ReviewRemark, 'annotation'>): string[] {
  const seen: string[] = [];
  for (const s of note.annotation?.shapes ?? []) if (!seen.includes(s.color)) seen.push(s.color);
  return seen;
}

export function rangeText(page: number, pageSize: number, total: number): string {
  if (total <= 0) return '';
  return `Showing ${(page - 1) * pageSize + 1}-${Math.min(total, page * pageSize)} of ${total}`;
}
