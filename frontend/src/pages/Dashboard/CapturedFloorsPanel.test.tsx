import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { MockCapture } from '@/data/mockData';

// The full icon barrel takes minutes to load under Vitest, and icons are irrelevant to what is asserted here.
vi.mock('@mui/icons-material', () => ({ ApartmentRounded: () => null }));

import CapturedFloorsPanel, { CAPTURED_FLOORS_PAGE_SIZE } from './CapturedFloorsPanel';

const cap = (id: string, tower: string, floor: string, at = '2026-12-12T08:00:00Z'): MockCapture => ({
  id, roomId: 'r', roomName: 'Room', projectId: 'p1', projectName: 'My Home Apas', towerId: tower, towerName: tower,
  floorLabel: floor, status: 'uploaded', reviewStatus: 'pending', uploadedBy: 'Apas', uploadedAt: at, capturedAt: at,
  reviewedBy: null, reviewNotes: null, assignedTo: null, fileCount: 1, sizeMb: 1, gradient: '',
} as unknown as MockCapture);

// React inserts <!-- --> between adjacent text nodes when server rendering; drop them so text reads as the user sees it.
const html = (el: React.ReactElement) => renderToString(el).replace(/<!-- -->/g, '');
const bodyRows = (markup: string) => (markup.match(/<tr[^>]*class="[^"]*MuiTableRow-hover/g) ?? []).length;

describe('CapturedFloorsPanel', () => {
  it('lists each captured tower and floor with its capture count and summary line', () => {
    const out = html(<CapturedFloorsPanel captures={[
      cap('1', 'Tower 1', 'Floor 34'), cap('2', 'Tower 1', 'Floor 34'), cap('3', 'Tower 2', 'Floor 15'),
    ]} />);
    expect(bodyRows(out)).toBe(2);
    expect(out).toContain('Tower 1');
    expect(out).toContain('Floor 34');
    expect(out).toContain('Floor 15');
    expect(out).toMatch(/2 floors[\s\S]*3 photos/);
    expect(out).toContain('Last visit');
  });

  it('shows the last visit date and time', () => {
    const out = html(<CapturedFloorsPanel captures={[cap('1', 'Tower 1', 'Floor 34', '2026-12-12T08:00:00Z')]} />);
    expect(out).toMatch(/12 Dec 2026/);
  });

  it('says so when nothing has been captured, instead of an empty table', () => {
    const out = html(<CapturedFloorsPanel captures={[]} />);
    expect(out).toContain('No floors captured yet');
    expect(out).not.toContain('<table');
  });

  it('shows a loading note rather than "none yet" while data loads', () => {
    const out = html(<CapturedFloorsPanel captures={[]} loading />);
    expect(out).toContain('Loading your captures');
    expect(out).not.toContain('No floors captured yet');
  });

  it('pages a long list instead of overflowing the page', () => {
    const caps = Array.from({ length: 20 }, (_, i) => cap(String(i), 'Tower 1', `Floor ${i + 1}`));
    const out = html(<CapturedFloorsPanel captures={caps} />);
    expect(bodyRows(out)).toBe(CAPTURED_FLOORS_PAGE_SIZE);
    expect(out).toContain(`Showing 1-${CAPTURED_FLOORS_PAGE_SIZE}`);
    expect(out).toContain('of 20');
    expect(out).toContain('MuiPagination-root');
    // the tallest floor comes first, and floors beyond the first page are not drawn
    expect(out).toContain('Floor 20');
    expect(out).not.toContain('Floor 1<');
  });

  it('has no pager when everything fits on one page', () => {
    const out = html(<CapturedFloorsPanel captures={[cap('1', 'Tower 1', 'Floor 1')]} />);
    expect(out).not.toContain('MuiPagination-root');
  });

  it('offers a tower filter only when there is more than one tower', () => {
    expect(html(<CapturedFloorsPanel captures={[cap('1', 'Tower 1', 'Floor 1')]} />)).not.toContain('Filter by tower');
    expect(html(<CapturedFloorsPanel captures={[cap('1', 'Tower 1', 'Floor 1'), cap('2', 'Tower 2', 'Floor 1')]} />)).toContain('Filter by tower');
  });
});

describe('CapturedFloorsPanel across several projects (manager and admin view)', () => {
  const two = [
    cap('1', 'Tower 1', 'Floor 34'),
    { ...cap('2', 'Tower 1', 'Floor 2'), projectId: 'p2', projectName: 'Skyline' } as MockCapture,
  ];

  it('offers a project filter and names the project on each row', () => {
    const out = html(<CapturedFloorsPanel captures={two} />);
    expect(out).toContain('Filter by project');
    expect(out).toContain('My Home Apas');
    expect(out).toContain('Skyline');
  });

  it('has no project filter for a single project, and uses the given heading', () => {
    const out = html(<CapturedFloorsPanel captures={[cap('1', 'Tower 1', 'Floor 1')]} title="Captured projects, towers and floors" />);
    expect(out).not.toContain('Filter by project');
    expect(out).toContain('Captured projects, towers and floors');
  });

  it('keeps the same tower name in two projects as separate rows', () => {
    const out = html(<CapturedFloorsPanel captures={two} />);
    expect(bodyRows(out)).toBe(2);
  });
});
