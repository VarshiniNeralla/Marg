import React, { useState } from 'react';
import { Box } from '@mui/material';
import { ViewInArRounded } from '@mui/icons-material';
import type { PanoramaSource } from '@/utils/panoramaSource';
import { PanoramaView } from './PanoramaView';

/**
 * A capture's 360 picture inside a card. It shows the small preview picture and nothing heavy: the full panorama and
 * its live WebGL viewer are only fetched once the person clicks it. Until then a page of cards costs a few
 * kilobytes each instead of several megabytes, and never runs into the browser's limit on live 3D views.
 *
 * `near` keeps the existing rule that a live viewer is dropped when its card is far off screen (the preview then
 * shows again, and the viewer comes back by itself when the card returns).
 */
export default function PanoramaTile({
  source, thumb, near, label, defaultLive = false, showHint = false, focusView,
}: { source: PanoramaSource; thumb: string | null; near: boolean; label: string; defaultLive?: boolean; showHint?: boolean; focusView?: string }) {
  const [live, setLive] = useState(defaultLive);

  if (live) {
    return <PanoramaView source={source} mounted={near} showHint={showHint} poster={thumb} focusView={focusView} />;
  }

  return (
    <Box
      component="button"
      type="button"
      onClick={() => setLive(true)}
      aria-label={`View ${label} in 360°`}
      data-testid="capture-panorama-poster"
      sx={{
        position: 'absolute', inset: 0, zIndex: 1, width: '100%', height: '100%', p: 0, m: 0, border: 0,
        background: 'transparent', cursor: 'pointer', display: 'block',
        '&:focus-visible': { outline: '2px solid #2563eb', outlineOffset: '-2px' },
      }}
    >
      {thumb && (
        <Box
          component="img" src={thumb} alt="" loading="lazy" decoding="async" draggable={false}
          onError={(e: React.SyntheticEvent<HTMLImageElement>) => { e.currentTarget.style.display = 'none'; }}
          sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      )}
      <Box
        sx={{
          position: 'absolute', left: { xs: 4, sm: 8 }, bottom: { xs: 4, sm: 8 }, display: 'inline-flex', alignItems: 'center', gap: 0.5,
          px: 1, py: 0.5, borderRadius: '8px', backgroundColor: 'rgba(15,23,42,0.62)', backdropFilter: 'blur(8px)',
          color: '#fff', fontSize: '0.6875rem', fontWeight: 600, pointerEvents: 'none',
        }}
      >
        <ViewInArRounded sx={{ fontSize: 13 }} />
        <Box component="span">{thumb ? 'View in 360°' : 'Tap to load 360°'}</Box>
      </Box>
    </Box>
  );
}
