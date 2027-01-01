import React from 'react';
import { Box, Typography } from '@mui/material';
import { ReplayRounded } from '@mui/icons-material';
import { colors } from '@theme/tokens';

interface Props {
  title: string;
  detail?: string;
  /** 0-100 when known; without it the bar just keeps moving. */
  progress?: number;
  gradient?: string;
  error?: string;
  onRetry?: () => void;
}

const FLOORS = 6;

/** Full-panel loading screen for opening a project: a tower that builds itself floor by floor. */
export default function ProjectLoading({ title, detail, progress, gradient, error, onRetry }: Props) {
  const fill = gradient ?? 'linear-gradient(135deg, #2563eb 0%, #1a56db 100%)';
  return (
    <Box
      role={error ? 'alert' : 'status'} aria-live="polite" data-testid="project-loading"
      sx={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', px: 2 }}
    >
      <Box aria-hidden sx={{
        display: 'flex', flexDirection: 'column-reverse', alignItems: 'center', gap: '5px', mb: 3, pb: '6px',
        borderBottom: `3px solid ${colors.borderLight}`, width: 132,
        '@keyframes floorUp': {
          '0%': { opacity: 0, transform: 'translateY(-16px) scaleX(0.9)' },
          '14%, 72%': { opacity: 1, transform: 'none' },
          '90%, 100%': { opacity: 0, transform: 'none' },
        },
        '@keyframes windowOn': { '0%, 100%': { opacity: 0.35 }, '50%': { opacity: 1 } },
      }}>
        {Array.from({ length: FLOORS }, (_, i) => (
          <Box key={i} sx={{
            width: 76, height: 15, borderRadius: '4px', background: error ? colors.borderLight : fill,
            display: 'flex', alignItems: 'center', justifyContent: 'space-evenly',
            animation: error ? 'none' : `floorUp 2.6s cubic-bezier(0.22,1,0.36,1) ${i * 0.17}s infinite both`,
            '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
          }}>
            {[0, 1, 2, 3].map(w => (
              <Box key={w} sx={{
                width: 7, height: 6, borderRadius: '1.5px', backgroundColor: 'rgba(255,255,255,0.9)',
                animation: error ? 'none' : `windowOn 1.3s ease-in-out ${((i * 3 + w * 2) % 7) * 0.16}s infinite`,
                '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
              }} />
            ))}
          </Box>
        ))}
      </Box>

      <Typography sx={{ fontSize: { xs: '1.125rem', md: '1.375rem' }, fontWeight: 800, color: colors.textStrong, letterSpacing: '-0.03em' }}>
        {title}
      </Typography>
      {(error || detail) && (
        <Typography sx={{ mt: 0.75, fontSize: '0.875rem', color: colors.textMuted, maxWidth: 420 }}>{error || detail}</Typography>
      )}

      {error ? onRetry && (
        <Box component="button" type="button" onClick={onRetry} sx={{
          mt: 2.5, display: 'inline-flex', alignItems: 'center', gap: 0.75, border: 'none', cursor: 'pointer',
          px: 2.25, py: 1, borderRadius: '10px', background: colors.primaryGradient, color: '#fff', fontSize: '0.875rem', fontWeight: 600,
        }}>
          <ReplayRounded sx={{ fontSize: 17 }} /> Try again
        </Box>
      ) : (
        <Box sx={{
          mt: 2.5, width: 'min(260px, 70vw)', height: 6, borderRadius: 999, overflow: 'hidden', backgroundColor: colors.borderLight,
          '@keyframes slideBar': { from: { transform: 'translateX(-100%)' }, to: { transform: 'translateX(260%)' } },
        }}>
          <Box sx={progress === undefined
            ? { height: '100%', width: '40%', borderRadius: 999, background: fill, animation: 'slideBar 1.25s ease-in-out infinite' }
            : { height: '100%', width: `${Math.max(6, progress)}%`, borderRadius: 999, background: fill, transition: 'width 400ms ease-out' }} />
        </Box>
      )}
    </Box>
  );
}
