import React from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { CheckRounded, WarningAmberRounded } from '@mui/icons-material';
import { colors } from '@theme/tokens';

/** One floor in a picker. `existing` = it already has data (a plan or points) that a replace would overwrite. */
export interface PickerRow {
  id: string;
  label: string;
  number: number;
  state: 'new' | 'existing' | 'blocked';
  /** Short badge text, e.g. "Has plan", "No plan". */
  note?: string;
}

/** Two-way switch at the top of a bulk dialog (e.g. Import Points / Replace Existing Points). */
export function ModeSwitch<T extends string>({ value, onChange, options, testId }: {
  value: T; onChange: (v: T) => void; testId?: string;
  options: { value: T; label: string; hint: string }[];
}) {
  const active = options.find(o => o.value === value);
  return (
    <Box sx={{ mb: 2 }}>
      <ToggleButtonGroup
        exclusive fullWidth value={value} onChange={(_, v) => v && onChange(v as T)} data-testid={testId}
        sx={{
          backgroundColor: colors.primarySoft, p: '3px', borderRadius: '12px', gap: '3px',
          '& .MuiToggleButtonGroup-grouped': {
            border: 0, borderRadius: '9px !important', textTransform: 'none', fontWeight: 700, fontSize: '0.8125rem',
            color: colors.textMuted, py: 0.875,
            '&.Mui-selected': { backgroundColor: '#fff', color: colors.textStrong, boxShadow: '0 1px 4px rgba(15,23,42,0.12)' },
          },
        }}
      >
        {options.map(o => (
          <ToggleButton key={o.value} value={o.value} data-testid={`${testId ?? 'mode'}-${o.value}`}>{o.label}</ToggleButton>
        ))}
      </ToggleButtonGroup>
      {active && <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, mt: 0.875, px: 0.5 }}>{active.hint}</Typography>}
    </Box>
  );
}

/** Tick-able grid of floors. Selectable tiles are `new` ones, plus `existing` ones when `allowExisting`. */
export function FloorPickerGrid({ rows, picked, onToggle, allowExisting, testPrefix, emptyText }: {
  rows: PickerRow[]; picked: Set<string>; onToggle: (id: string) => void; allowExisting: boolean; testPrefix: string; emptyText: string;
}) {
  if (rows.length === 0) {
    return <Typography sx={{ p: 2, fontSize: '0.8125rem', color: colors.textMuted }}>{emptyText}</Typography>;
  }
  return (
    <Box sx={{
      display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)' }, gap: 0.75,
      maxHeight: 300, overflowY: 'auto', p: 0.75, borderRadius: '12px',
      border: `1px solid ${colors.borderLight}`, backgroundColor: 'rgba(15,23,42,0.015)',
    }}>
      {rows.map(r => {
        const selectable = r.state === 'new' || (r.state === 'existing' && allowExisting);
        const on = selectable && picked.has(r.id);
        const warn = r.state === 'existing' && allowExisting;
        return (
          <Box
            key={r.id} role="checkbox" aria-checked={on} aria-disabled={!selectable} tabIndex={selectable ? 0 : -1}
            data-testid={`${testPrefix}-${r.number}`}
            onClick={() => selectable && onToggle(r.id)}
            onKeyDown={e => { if (selectable && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); onToggle(r.id); } }}
            sx={{
              display: 'flex', alignItems: 'center', gap: 0.875, px: 1, py: 0.875, borderRadius: '10px', minWidth: 0,
              cursor: selectable ? 'pointer' : 'not-allowed', userSelect: 'none', outline: 'none',
              border: `1.5px solid ${on ? (warn ? colors.warning : colors.primary) : colors.borderLight}`,
              backgroundColor: on ? (warn ? colors.warningBg : colors.primarySoft) : '#fff',
              opacity: selectable ? 1 : 0.55,
              transition: 'border-color 120ms, background-color 120ms',
              '&:hover': selectable ? { borderColor: warn ? colors.warning : colors.primary } : undefined,
              '&:focus-visible': { boxShadow: `0 0 0 2px ${colors.primarySoft}` },
            }}
          >
            <Box sx={{
              width: 18, height: 18, borderRadius: '6px', flexShrink: 0, display: 'grid', placeItems: 'center',
              border: `1.5px solid ${on ? (warn ? colors.warning : colors.primary) : colors.border}`,
              backgroundColor: on ? (warn ? colors.warning : colors.primary) : 'transparent', color: '#fff',
            }}>
              {on && <CheckRounded sx={{ fontSize: 14 }} />}
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography noWrap sx={{ fontSize: '0.8125rem', fontWeight: 600, color: colors.textStrong, lineHeight: 1.25 }}>{r.label}</Typography>
              {r.note && (
                <Typography noWrap sx={{ fontSize: '0.6875rem', lineHeight: 1.2, color: warn ? colors.warning : colors.textMuted, fontWeight: warn ? 700 : 500 }}>
                  {warn ? `${r.note} · will be replaced` : r.note}
                </Typography>
              )}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

/** Small header row above a picker: "<count> selected" and the quick-select buttons. */
export function PickerToolbar({ selected, children }: { selected: number; children: React.ReactNode }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 0.75, flexWrap: 'wrap' }}>
      <Typography sx={{ fontSize: '0.8125rem', fontWeight: 700, color: colors.textStrong }}>{selected} selected</Typography>
      <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>{children}</Box>
    </Box>
  );
}

export function QuickButton({ children, onClick, testId, tone = 'primary' }: {
  children: React.ReactNode; onClick: () => void; testId?: string; tone?: 'primary' | 'warning' | 'muted';
}) {
  const color = tone === 'warning' ? colors.warning : tone === 'muted' ? colors.textMuted : colors.primary;
  return (
    <Button
      size="small" onClick={onClick} data-testid={testId}
      sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.75rem', minWidth: 0, px: 1, borderRadius: '8px', color, '&:hover': { backgroundColor: tone === 'warning' ? colors.warningBg : colors.primarySoft } }}
    >
      {children}
    </Button>
  );
}

/** Explicit "are you sure" step before anything existing is overwritten. */
export function ConfirmReplaceDialog({ open, title, floors, children, confirmLabel, onConfirm, onCancel, busy }: {
  open: boolean; title: string; floors: string[]; children: React.ReactNode; confirmLabel: string;
  onConfirm: () => void; onCancel: () => void; busy?: boolean;
}) {
  return (
    <Dialog open={open} onClose={busy ? undefined : onCancel} fullWidth maxWidth="xs" slotProps={{ paper: { sx: { borderRadius: '16px', m: { xs: 2, sm: 4 } } } }}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, fontSize: '1rem', fontWeight: 700, color: colors.textStrong }}>
        <WarningAmberRounded sx={{ color: colors.warning }} /> {title}
      </DialogTitle>
      <DialogContent sx={{ pt: '4px !important' }} data-testid="confirm-replace">
        <Typography sx={{ fontSize: '0.875rem', color: colors.textStrong, mb: 1.25 }}>{children}</Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mb: 1.5, maxHeight: 110, overflowY: 'auto' }}>
          {floors.map(f => (
            <Box key={f} sx={{ px: 1, py: 0.25, borderRadius: '99px', fontSize: '0.75rem', fontWeight: 600, color: colors.warning, backgroundColor: colors.warningBg }}>{f}</Box>
          ))}
        </Box>
        <Alert severity="info" sx={{ borderRadius: '10px', fontSize: '0.8125rem' }}>Floors you did not select are not touched.</Alert>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
        <Button onClick={onCancel} disabled={busy} data-testid="confirm-replace-cancel" sx={{ borderRadius: '8px', textTransform: 'none', color: colors.textMuted }}>Go back</Button>
        <Button
          onClick={onConfirm} disabled={busy} variant="contained" data-testid="confirm-replace-yes"
          sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, boxShadow: 'none', backgroundColor: colors.warning, '&:hover': { backgroundColor: '#b45309', boxShadow: 'none' } }}
        >
          {confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Common dialog header: icon tile, title, one-line description. */
export function DialogHeader({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle: string }) {
  return (
    <DialogTitle sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5, pb: 1.5 }}>
      <Box sx={{ width: 40, height: 40, borderRadius: '12px', flexShrink: 0, display: 'grid', placeItems: 'center', backgroundColor: colors.primarySoft, color: colors.primary }}>
        {icon}
      </Box>
      <Box>
        <Typography sx={{ fontSize: '1.0625rem', fontWeight: 800, color: colors.textStrong, letterSpacing: '-0.01em', lineHeight: 1.25 }}>{title}</Typography>
        <Typography sx={{ fontSize: '0.8125rem', fontWeight: 400, color: colors.textMuted, mt: 0.25 }}>{subtitle}</Typography>
      </Box>
    </DialogTitle>
  );
}

export const primaryButtonSx = {
  borderRadius: '10px', textTransform: 'none', fontWeight: 700, px: 2.5, boxShadow: 'none', background: colors.primaryGradient,
} as const;
