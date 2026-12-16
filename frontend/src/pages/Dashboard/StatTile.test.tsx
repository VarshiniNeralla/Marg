import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

// The full icon barrel takes minutes to load under Vitest, and icons are irrelevant to what is asserted here.
vi.mock('@mui/icons-material', () => ({ ArrowForwardRounded: () => null }));

import { StatTile, StatTileGrid } from './StatTile';

const html = (el: React.ReactElement) => renderToString(<MemoryRouter>{el}</MemoryRouter>).replace(/<!-- -->/g, '');

describe('StatTile', () => {
  it('shows the label, the number and the short note', () => {
    const out = html(<StatTile label="Captures" value="3,809" sub="12 in the last 7 days" color="#0891b2" icon={<span />} />);
    expect(out).toContain('Captures');
    expect(out).toContain('3,809');
    expect(out).toContain('12 in the last 7 days');
  });

  it('is a plain card, not a link, when it has no destination', () => {
    const out = html(<StatTile label="Reviewed" value="4" sub="tours reviewed" color="#16a34a" icon={<span />} />);
    expect(out).not.toContain('<a ');
  });

  it('links to the destination when one is given', () => {
    const out = html(<StatTile label="Projects" value="2" sub="2 active" color="#2563eb" icon={<span />} to="/projects" />);
    expect(out).toMatch(/<a [^>]*href="\/projects"/);
  });

  it('accepts a destination with router state, such as which tab to open', () => {
    const out = html(<StatTile label="Pending Reviews" value="5" sub="awaiting your action" color="#d97706" icon={<span />} to={{ pathname: '/reviews', state: { tab: 'pending' } }} />);
    expect(out).toMatch(/<a [^>]*href="\/reviews"/);
  });
});

describe('StatTileGrid', () => {
  it('holds all of its tiles', () => {
    const out = html(
      <StatTileGrid>
        <StatTile label="A" value="1" sub="a" color="#000" icon={<span />} />
        <StatTile label="B" value="2" sub="b" color="#000" icon={<span />} />
      </StatTileGrid>,
    );
    expect(out).toContain('>A<');
    expect(out).toContain('>B<');
  });
});
