import React, { useRef } from 'react';
import { Box, Typography } from '@mui/material';
import { colors } from '@theme/tokens';
import { formatDateTime } from '@/utils/dateFormat';
import type { EvidenceItem } from '@/utils/evidenceImages';
import { evidenceTitle } from '@/utils/evidenceImages';
import type { PanoramaSource } from '@/utils/panoramaSource';
import { Overlay, useNearViewport } from './PanoramaView';
import PanoramaTile from './PanoramaTile';

// Other files import the viewer pieces from here; they now live in PanoramaView.tsx.
export { PanoramaView, PanoramaLoading, useNearViewport } from './PanoramaView';

const ROLE_LABEL = { direct: 'Direct evidence', inferred: 'Inferred evidence' } as const;

/**
 * One evidence capture as a draggable 360 panorama with its facts. The sphere viewer only exists while the card is
 * near the screen, so a page with many evidence images never holds more than a few WebGL contexts at once.
 */
export default function EvidencePanoramaCard({
  item, source,
}: {
  item: EvidenceItem;
  /** null while the capture is still being fetched */
  source: PanoramaSource | null;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const near = useNearViewport(hostRef);

  const date = formatDateTime(item.capturedAt);
  const role = (item.role === 'inferred' && item.inferredNote) || ROLE_LABEL[item.role] || 'Evidence';
  return (
    <Box
      data-testid="evidence-card"
      sx={{ borderRadius: '14px', overflow: 'hidden', border: `1px solid ${colors.borderLight}`, backgroundColor: '#fff' }}
    >
      <Box ref={hostRef} sx={{ position: 'relative', height: { xs: 260, sm: 340, md: 380 }, backgroundColor: '#0f1929' }}>
        {source
          ? <PanoramaTile source={source} thumb={source.thumbnail ?? null} near={near} label={evidenceTitle(item)} showHint focusView={item.views[0]} />
          : <Overlay icon="loading" text="Loading…" />}
      </Box>
      <Box sx={{ p: 1.25 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap', mb: 0.25 }}>
          <Box
            component="span"
            sx={{
              px: 0.75, py: 0.125, borderRadius: '6px', fontSize: '0.6875rem', fontWeight: 700,
              color: item.role === 'direct' ? colors.success : colors.info,
              backgroundColor: item.role === 'direct' ? colors.successBg : colors.infoBg,
            }}
          >
            {role}
          </Box>
          <Typography sx={{ fontSize: '0.875rem', fontWeight: 700, color: colors.textStrong }}>{evidenceTitle(item)}</Typography>
        </Box>
        <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted }}>
          {date}
          {item.views.length > 0 ? ` · Seen in: ${item.views.join(', ')}` : ''}
        </Typography>
      </Box>
    </Box>
  );
}
