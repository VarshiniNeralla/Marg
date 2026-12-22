import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { PanoramaSource } from '@/utils/panoramaSource';
import { DEFAULT_PANO_ORIENTATION } from '@/utils/panoramaSource';

vi.mock('@mui/icons-material', () => ({ ViewInArRounded: () => null }));
// The real viewer needs a browser (WebGL). The stub records what the tile hands it.
vi.mock('./PanoramaView', () => ({
  PanoramaView: (p: { mounted: boolean; poster?: string | null; showHint?: boolean }) => (
    <div data-testid="live-viewer-stub" data-mounted={String(p.mounted)} data-poster={p.poster ?? ''} data-hint={String(!!p.showHint)} />
  ),
}));

import PanoramaTile from './PanoramaTile';

const visible = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<!-- -->/g, '');
const source: PanoramaSource = { url: 'https://media.test/big-panorama.jpg', stitched: true, orientation: DEFAULT_PANO_ORIENTATION };

describe('PanoramaTile', () => {
  it('shows only the small preview before any click, with no live viewer and no big image', () => {
    const html = visible(renderToString(<PanoramaTile source={source} thumb="https://media.test/thumb.jpg" near label="Flat 01 · Drawing" />));
    expect(html).toContain('data-testid="capture-panorama-poster"');
    expect(html).toContain('src="https://media.test/thumb.jpg"');
    expect(html).toContain('View in 360°');
    expect(html).toContain('aria-label="View Flat 01 · Drawing in 360°"');
    expect(html).not.toContain('live-viewer-stub');
    // The multi-megabyte panorama is not even referenced until the click.
    expect(html).not.toContain('big-panorama.jpg');
  });

  it('is a real button, so it can be reached and opened from the keyboard', () => {
    const html = visible(renderToString(<PanoramaTile source={source} thumb="https://media.test/thumb.jpg" near label="x" />));
    expect(html).toMatch(/<button[^>]*type="button"/);
  });

  it('still offers a click target when the capture has no preview picture', () => {
    const html = visible(renderToString(<PanoramaTile source={source} thumb={null} near label="x" />));
    expect(html).toContain('Tap to load 360°');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('live-viewer-stub');
  });

  it('after the click hands the live viewer the panorama and keeps the preview as its poster', () => {
    const html = visible(renderToString(<PanoramaTile source={source} thumb="https://media.test/thumb.jpg" near label="x" defaultLive />));
    expect(html).toContain('live-viewer-stub');
    expect(html).toContain('data-mounted="true"');
    expect(html).toContain('data-poster="https://media.test/thumb.jpg"');
    expect(html).not.toContain('capture-panorama-poster');
  });

  it('passes the drag hint through when asked (evidence cards keep it, gallery cards do not)', () => {
    const on = visible(renderToString(<PanoramaTile source={source} thumb={null} near label="x" defaultLive showHint />));
    const off = visible(renderToString(<PanoramaTile source={source} thumb={null} near label="x" defaultLive />));
    expect(on).toContain('data-hint="true"');
    expect(off).toContain('data-hint="false"');
  });

  it('lets the live viewer unmount when the card is off screen (mounted follows near)', () => {
    const html = visible(renderToString(<PanoramaTile source={source} thumb={null} near={false} label="x" defaultLive />));
    expect(html).toContain('data-mounted="false"');
  });
});
