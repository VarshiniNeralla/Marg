import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { PanoramaSource } from '@/utils/panoramaSource';
import { DEFAULT_PANO_ORIENTATION } from '@/utils/panoramaSource';
import type { EvidenceItem } from '@/utils/evidenceImages';

vi.mock('@mui/icons-material', () => ({ ViewInArRounded: () => null }));
// The live viewer needs a browser (WebGL); the card must not even build one before a click.
vi.mock('./PanoramaView', () => ({
  PanoramaView: () => <div data-testid="live-viewer-stub" />,
  PanoramaLoading: () => null,
  Overlay: ({ text }: { text: string }) => <div data-testid="overlay">{text}</div>,
  useNearViewport: () => true,
}));

import EvidencePanoramaCard from './EvidencePanoramaCard';

const visible = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<!-- -->/g, '');
const item = { captureId: 'cap1', role: 'direct', flatName: 'Flat A', roomName: 'Living', views: ['wall_90'], capturedAt: null, confidencePct: 90 } as EvidenceItem;
const source = (thumbnail: string | null): PanoramaSource => ({
  url: 'https://media.test/big-panorama.jpg', stitched: true, orientation: DEFAULT_PANO_ORIENTATION, thumbnail,
});

describe('EvidencePanoramaCard', () => {
  it('shows the small preview and a click target instead of a live viewer', () => {
    const html = visible(renderToString(<EvidencePanoramaCard item={item} source={source('https://media.test/thumb.jpg')} />));
    expect(html).toContain('data-testid="evidence-card"');
    expect(html).toContain('data-testid="capture-panorama-poster"');
    expect(html).toContain('src="https://media.test/thumb.jpg"');
    expect(html).toContain('View in 360°');
    expect(html).not.toContain('live-viewer-stub');
    expect(html).not.toContain('big-panorama.jpg');   // the multi-megabyte image is not requested until the click
  });

  it('still keeps the card facts (role, title, seen-in views)', () => {
    const html = visible(renderToString(<EvidencePanoramaCard item={item} source={source('https://media.test/thumb.jpg')} />));
    expect(html).toContain('Direct evidence');
    expect(html).toContain('Seen in: wall_90');
  });

  it('offers a plain click target when the capture has no preview picture', () => {
    const html = visible(renderToString(<EvidencePanoramaCard item={item} source={source(null)} />));
    expect(html).toContain('Tap to load 360°');
    expect(html).not.toContain('live-viewer-stub');
  });

  it('shows the loading state while the capture itself is still being fetched', () => {
    const html = visible(renderToString(<EvidencePanoramaCard item={item} source={null} />));
    expect(html).toContain('Loading…');
    expect(html).not.toContain('capture-panorama-poster');
  });
});
