import React, { useMemo, useState } from 'react';
import { Box, Checkbox, Chip, Collapse, IconButton, InputAdornment, TextField, Typography, Button } from '@mui/material';
import { ExpandMoreRounded, SearchRounded } from '@mui/icons-material';

export interface PickGroup { id: string; name: string; floors: { id: string; label: string }[] }

/** Natural order: "Floor 2" before "Floor 10". */
const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, undefined, { numeric: true });

/** Which towers/floors to analyse. Built to stay usable with many towers: search, collapsible towers, compact chips. */
export default function FloorPicker({
  groups, picked, onToggleFloor, onToggleTower, onSetPicked,
}: {
  groups: PickGroup[];
  picked: Set<string>;
  onToggleFloor: (id: string) => void;
  onToggleTower: (ids: string[]) => void;
  onSetPicked: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const q = query.trim().toLowerCase();

  const shown = useMemo(() => groups
    .map(g => {
      const towerHit = !!q && g.name.toLowerCase().includes(q);
      const floors = (!q || towerHit ? g.floors : g.floors.filter(f => f.label.toLowerCase().includes(q))).slice().sort(byLabel);
      return { ...g, floors };
    })
    .filter(g => g.floors.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), [groups, q]);

  const allIds = useMemo(() => groups.flatMap(g => g.floors.map(f => f.id)), [groups]);
  const toggleOpen = (id: string) => setOpen(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <Box data-testid="floor-picker-list">
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', mb: 1.5 }}>
        <TextField
          size="small"
          placeholder="Search towers or floors"
          value={query}
          onChange={e => setQuery(e.target.value)}
          sx={{ flex: 1, minWidth: 200 }}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchRounded sx={{ fontSize: 18 }} /></InputAdornment>, 'aria-label': 'Search towers or floors' } }}
        />
        <Button size="small" onClick={() => onSetPicked(allIds)} sx={{ textTransform: 'none', fontWeight: 600 }}>Select all</Button>
        <Button size="small" onClick={() => onSetPicked([])} disabled={picked.size === 0} sx={{ textTransform: 'none', fontWeight: 600 }}>Clear</Button>
        <Typography data-testid="picked-count" sx={{ fontSize: '0.8125rem', color: '#6b7280', fontWeight: 600 }}>
          {picked.size} of {allIds.length} selected
        </Typography>
      </Box>

      <Box sx={{ maxHeight: 360, overflowY: 'auto', border: '1px solid #e4e7ec', borderRadius: '10px' }}>
        {shown.length === 0 && (
          <Typography sx={{ p: 2, fontSize: '0.8125rem', color: '#6b7280' }}>Nothing matches "{query}".</Typography>
        )}
        {shown.map((g, i) => {
          const ids = g.floors.map(f => f.id);
          const total = groups.find(x => x.id === g.id)?.floors.length ?? ids.length;
          const on = (groups.find(x => x.id === g.id)?.floors ?? g.floors).filter(f => picked.has(f.id)).length;
          const expanded = !!q || open.has(g.id);
          return (
            <Box key={g.id} sx={{ borderTop: i ? '1px solid #eef0f3' : 'none' }}>
              <Box
                onClick={() => toggleOpen(g.id)}
                sx={{ display: 'flex', alignItems: 'center', px: 1, py: 0.25, cursor: 'pointer', '&:hover': { backgroundColor: '#f9fafb' } }}
              >
                <Checkbox
                  size="small"
                  checked={on === total && total > 0}
                  indeterminate={on > 0 && on < total}
                  onClick={e => e.stopPropagation()}
                  onChange={() => onToggleTower(ids)}
                  slotProps={{ input: { 'aria-label': `Select tower ${g.name}` } }}
                />
                <Typography sx={{ fontWeight: 700, fontSize: '0.875rem', flex: 1 }}>{g.name}</Typography>
                <Typography sx={{ fontSize: '0.75rem', color: on ? '#2563eb' : '#9ca3af', fontWeight: 600, mr: 0.5 }}>
                  {on}/{total} floors
                </Typography>
                <IconButton size="small" aria-label={expanded ? `Collapse ${g.name}` : `Expand ${g.name}`} tabIndex={-1}>
                  <ExpandMoreRounded sx={{ fontSize: 20, transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />
                </IconButton>
              </Box>
              <Collapse in={expanded} unmountOnExit>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, px: 1.5, pb: 1.25, pt: 0.25 }}>
                  {g.floors.map(f => (
                    <Chip
                      key={f.id}
                      size="small"
                      label={f.label}
                      clickable
                      aria-label={`Select floor ${f.label} in ${g.name}`}
                      aria-pressed={picked.has(f.id)}
                      color={picked.has(f.id) ? 'primary' : 'default'}
                      variant={picked.has(f.id) ? 'filled' : 'outlined'}
                      onClick={() => onToggleFloor(f.id)}
                    />
                  ))}
                </Box>
              </Collapse>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
