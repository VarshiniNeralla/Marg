import React from 'react';
import { Box, Typography } from '@mui/material';
import { ArrowForwardRounded } from '@mui/icons-material';
import { Link } from 'react-router-dom';
import { colors } from '@theme/tokens';

export interface StatTileLink {
  pathname: string;
  /** Router state handed to the destination page (for example which tab to open). */
  state?: unknown;
}

export interface StatTileProps {
  label: string;
  value: string;
  sub: string;
  color: string;
  icon: React.ReactNode;
  to?: string | StatTileLink;
}

/**
 * One number on the Overview pages. Every role uses this tile, so Admin, Manager and
 * Engineer dashboards look the same: icon and label on top, the number, then a short note.
 */
export function StatTile({ label, value, sub, color, icon, to }: StatTileProps) {
  const link = typeof to === 'string' ? { pathname: to } : to;
  return (
    <Box
      {...(link ? { component: Link, to: link.pathname, state: link.state } : {})}
      sx={{
        display: 'flex', flexDirection: 'column', gap: 1.5,
        minWidth: 0, height: '100%',
        p: { xs: 1.75, sm: 2.25 }, borderRadius: '16px',
        backgroundColor: colors.card,
        border: `1px solid ${colors.borderLight}`,
        boxShadow: '0 1px 2px rgba(16,24,40,0.04)',
        textDecoration: 'none', color: 'inherit',
        transition: 'box-shadow 160ms ease, border-color 160ms ease, transform 160ms ease',
        ...(link && {
          cursor: 'pointer',
          '&:hover': { borderColor: `${color}55`, boxShadow: '0 6px 20px rgba(16,24,40,0.08)', transform: 'translateY(-1px)' },
          '&:hover .stat-arrow': { opacity: 1, transform: 'translateX(0)' },
        }),
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
        <Box
          sx={{
            width: 34, height: 34, borderRadius: '10px', flexShrink: 0,
            backgroundColor: `${color}14`, color,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            '& svg': { fontSize: 18 },
          }}
        >
          {icon}
        </Box>
        <Typography noWrap sx={{ flex: 1, minWidth: 0, fontSize: '0.8125rem', fontWeight: 600, color: colors.textMuted }}>
          {label}
        </Typography>
        {link && (
          <ArrowForwardRounded
            className="stat-arrow"
            sx={{ fontSize: 16, color, flexShrink: 0, opacity: 0, transform: 'translateX(-4px)', transition: 'opacity 160ms ease, transform 160ms ease' }}
          />
        )}
      </Box>

      <Box sx={{ minWidth: 0 }}>
        <Typography
          sx={{
            fontSize: { xs: '1.75rem', sm: '2rem' }, fontWeight: 800, lineHeight: 1,
            color: colors.textStrong, letterSpacing: '-0.035em', fontVariantNumeric: 'tabular-nums',
          }}
        >
          {value}
        </Typography>
        <Typography noWrap sx={{ mt: 0.75, fontSize: '0.75rem', color: colors.textMuted }}>
          {sub}
        </Typography>
      </Box>
    </Box>
  );
}

/** Four tiles per row on a laptop, two by two on a phone, all the same height. */
export function StatTileGrid({ children }: { children: React.ReactNode }) {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' },
        gridAutoRows: '1fr',
        gap: { xs: 1.25, sm: 1.75 },
        mb: 3.5,
        width: '100%', minWidth: 0,
      }}
    >
      {children}
    </Box>
  );
}

export default StatTile;
