import React from 'react';
import { Box, MenuItem, Select, Typography } from '@mui/material';
import { CalendarTodayRounded, CompareRounded, VerticalSplitRounded } from '@mui/icons-material';
import { snapOptionLabel, type CompareView, type SnapLike } from '@/utils/tourCompare';

interface Props {
  timeline: readonly SnapLike[];
  view: CompareView;
  onViewChange: (v: CompareView) => void;
  /** Date shown in "single" and "with latest". */
  selectedId: string;
  onSelect: (id: string) => void;
  beforeId: string;
  afterId: string;
  onBeforeChange: (id: string) => void;
  onAfterChange: (id: string) => void;
}

const BLUE = '#2563eb';
const GREEN = '#16a34a';
const VIOLET = '#7c3aed';

const VIEWS: { value: CompareView; label: string; hint: string; icon: React.ReactNode }[] = [
  { value: 'single', label: 'One date', hint: 'Look at one visit', icon: <CalendarTodayRounded sx={{ fontSize: 16 }} /> },
  { value: 'withLatest', label: 'With latest', hint: 'A date next to the latest', icon: <VerticalSplitRounded sx={{ fontSize: 17 }} /> },
  { value: 'beforeAfter', label: 'Before & After', hint: 'Any two dates side by side', icon: <CompareRounded sx={{ fontSize: 17 }} /> },
];

/**
 * Pick a capture date to view, put it next to the latest, or set two dates side by side (Before & After).
 * Every row names a real capture date and time, so it is clear which visit is on screen.
 * With a single capture there is nothing to choose or compare, so only a short note is shown.
 */
export default function DateViewControls({
  timeline, view, onViewChange, selectedId, onSelect, beforeId, afterId, onBeforeChange, onAfterChange,
}: Props) {
  const canCompare = timeline.length >= 2;

  if (!canCompare) {
    return (
      <Box
        data-testid="date-view-controls"
        sx={{ mb: 1.5, px: 1.5, py: 1.25, borderRadius: '12px', backgroundColor: '#f8fafc', border: '1px dashed #cbd5e1' }}
      >
        <Typography sx={{ fontSize: '0.8125rem', color: '#475569', fontWeight: 600 }}>
          Recapture this floor to add another date, then compare how this spot changes.
        </Typography>
      </Box>
    );
  }

  const dateSelect = (label: string, dot: string, value: string, onChange: (id: string) => void, testId: string) => (
    <Box sx={{ flex: '1 1 240px', minWidth: 0 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.625 }}>
        <Box sx={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: dot }} />
        <Typography sx={{ fontSize: '0.6875rem', fontWeight: 800, color: '#475569', letterSpacing: '0.04em', textTransform: 'uppercase' }}>{label}</Typography>
      </Box>
      <Select
        size="small"
        fullWidth
        value={value}
        onChange={e => onChange(String(e.target.value))}
        inputProps={{ 'aria-label': label, 'data-testid': testId }}
        sx={{
          borderRadius: '12px', fontSize: '0.8125rem', fontWeight: 600, backgroundColor: '#fff',
          '& .MuiOutlinedInput-notchedOutline': { borderColor: '#e2e8f0' },
          '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: '#94a3b8' },
        }}
        MenuProps={{ slotProps: { paper: { sx: { maxHeight: 320, borderRadius: '12px', mt: 0.5 } } } }}
      >
        {timeline.map((s, i) => (
          <MenuItem key={s.id} value={s.id} sx={{ fontSize: '0.8125rem' }}>
            {snapOptionLabel(s, i, timeline.length)}
          </MenuItem>
        ))}
      </Select>
    </Box>
  );

  const current = VIEWS.find(v => v.value === view) ?? VIEWS[0];

  return (
    <Box data-testid="date-view-controls" sx={{ mb: 1.75, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
      <Box>
        <Box
          role="group"
          aria-label="How to look at the dates"
          sx={{ display: 'flex', p: '4px', gap: '4px', borderRadius: '14px', backgroundColor: '#eef2f7', border: '1px solid #e2e8f0' }}
        >
          {VIEWS.map(v => {
            const on = view === v.value;
            return (
              <Box
                key={v.value}
                role="button"
                tabIndex={0}
                aria-pressed={on}
                data-testid={`view-${v.value}`}
                onClick={() => onViewChange(v.value)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onViewChange(v.value); } }}
                sx={{
                  flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.75,
                  px: { xs: 0.75, sm: 1.5 }, py: 0.875, borderRadius: '10px', fontSize: { xs: '0.75rem', sm: '0.8125rem' }, fontWeight: 700,
                  userSelect: 'none', cursor: 'pointer', whiteSpace: 'nowrap',
                  color: on ? BLUE : '#64748b', backgroundColor: on ? '#fff' : 'transparent',
                  boxShadow: on ? '0 1px 2px rgba(15,23,42,0.08), 0 4px 10px rgba(37,99,235,0.12)' : 'none',
                  transition: 'all 160ms', outline: 'none',
                  '&:hover': { color: on ? BLUE : '#334155' },
                  '&:focus-visible': { boxShadow: `0 0 0 2px ${BLUE}55` },
                  '& svg': { flexShrink: 0 },
                  '& .seg-label': { overflow: 'hidden', textOverflow: 'ellipsis' },
                }}
              >
                {v.icon}
                <span className="seg-label">{v.label}</span>
              </Box>
            );
          })}
        </Box>
        <Typography sx={{ mt: 0.75, ml: 0.5, fontSize: '0.75rem', color: '#64748b' }}>{current.hint}</Typography>
      </Box>

      {view !== 'beforeAfter' && (
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
          {dateSelect(view === 'withLatest' ? 'This date, compared with the latest' : 'Capture date', view === 'withLatest' ? VIOLET : BLUE, selectedId, onSelect, 'date-select')}
        </Box>
      )}
      {view === 'beforeAfter' && (
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
          {dateSelect('Before', BLUE, beforeId, onBeforeChange, 'before-select')}
          {dateSelect('After', GREEN, afterId, onAfterChange, 'after-select')}
        </Box>
      )}
    </Box>
  );
}
