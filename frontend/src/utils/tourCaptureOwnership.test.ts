import { describe, expect, it } from 'vitest';
import { tourCaptureOwnership } from './tourCaptureOwnership';

const tour = {
  towerId: 't6',
  floorLabel: 'Floor 9',
  steps: [
    { pinId: 'p1', captureId: 'c1', sequenceNumber: 1, label: 'Pin 1', panoramaUrl: null },
    { pinId: 'p2', captureId: 'c2', sequenceNumber: 2, label: 'Pin 2', panoramaUrl: null },
    { pinId: 'p3', captureId: 'c3', sequenceNumber: 3, label: 'Pin 3', panoramaUrl: null },
    { pinId: 'p4', captureId: 'c4', sequenceNumber: 4, label: 'Pin 4', panoramaUrl: null },
  ],
};

describe('tourCaptureOwnership', () => {
  it('counts photos stored under another floor as not belonging to this tour', () => {
    const caps = new Map([
      ['c1', { id: 'c1', towerId: 't6', floorLabel: 'Floor 9' }],
      ['c2', { id: 'c2', towerId: 't2', floorLabel: 'Floor 35' }],
      ['c3', { id: 'c3', towerId: 't2', floorLabel: 'Floor 35' }],
      ['c4', { id: 'c4', towerId: 't6', floorLabel: 'Floor 8' }],
    ]);
    expect(tourCaptureOwnership(tour, caps)).toEqual({ total: 4, fromThisFloor: 1, fromOtherFloors: 3 });
  });

  it('does not accuse a tour when the photos are not loaded or have no location', () => {
    const caps = new Map([['c1', { id: 'c1', towerId: '', floorLabel: '' }]]);
    expect(tourCaptureOwnership(tour, caps)).toEqual({ total: 4, fromThisFloor: 4, fromOtherFloors: 0 });
  });

  it('a clean tour reports no foreign photos', () => {
    const caps = new Map(['c1', 'c2', 'c3', 'c4'].map(id => [id, { id, towerId: 't6', floorLabel: 'Floor 9' }] as const));
    expect(tourCaptureOwnership(tour, caps).fromOtherFloors).toBe(0);
  });
});
