import React, { useMemo, useState } from 'react';
import {
  Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem,
  Switch, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import { AddRounded, CloseRounded } from '@mui/icons-material';
import { colors } from '@theme/tokens';
import { useWorkflowStore } from '@store/workflowStore';
import {
  CLUBHOUSE_NAME, MAX_CLUBHOUSE_FLOORS, MAX_OTHER_AREAS, MAX_PODIUM, OTHER_AREAS_NAME, OTHER_AREA_SUGGESTIONS,
  PODIUM_NAME, isAreaContainer, planClubhouse, planOtherAreas, planPodium, planTowerAreas, type FloorSpec,
} from '@/utils/nonTowerAreas';
import { MAX_BASEMENTS } from '@/utils/floorNaming';

const field = { '& .MuiOutlinedInput-root': { borderRadius: '10px' } };
const ALL = '__all__';

const count = (v: string, max: number) => Math.max(0, Math.min(max, Math.floor(Number(v)) || 0));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What a plan will add, in a sentence people can check before saving. */
function summary(specs: FloorSpec[]): string {
  if (specs.length === 0) return 'Nothing new to add. These areas already exist.';
  const shown = specs.slice(0, 4).map(s => s.label).join(', ');
  return `Will add ${plural(specs.length, 'area')}: ${shown}${specs.length > 4 ? `, and ${specs.length - 4} more` : ''}`;
}

export default function NonTowerAreasDialog({ projectId, open, onClose }: { projectId: string; open: boolean; onClose: () => void }) {
  const towers = useWorkflowStore(s => s.towers);
  const floors = useWorkflowStore(s => s.floors);
  const createTower = useWorkflowStore(s => s.createTower);
  const createFloor = useWorkflowStore(s => s.createFloor);

  const projectTowers = useMemo(
    () => towers.filter(t => t.projectId === projectId && !isAreaContainer(t)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    [towers, projectId],
  );
  const clubhouse = towers.find(t => t.projectId === projectId && t.areaKind === 'clubhouse');
  const podiumBox = towers.find(t => t.projectId === projectId && t.areaKind === 'podium');
  const other = towers.find(t => t.projectId === projectId && t.areaKind === 'common');

  const [tab, setTab] = useState(0);
  // Towers: basements and the tower's own terrace
  const [towerId, setTowerId] = useState<string>(ALL);
  const [tBase, setTBase] = useState('0');
  const [tTerrace, setTTerrace] = useState(true);
  // Podium (its own group, like the clubhouse)
  const [pLevels, setPLevels] = useState('1');
  const [pTerrace, setPTerrace] = useState(false);
  // Clubhouse
  const [cOn, setCOn] = useState(false);
  const [cBase, setCBase] = useState('0');
  const [cGround, setCGround] = useState(true);
  const [cAbove, setCAbove] = useState('1');
  const [cTerrace, setCTerrace] = useState(true);
  // Other areas
  const [names, setNames] = useState<string[]>([]);
  const [draft, setDraft] = useState('');

  const numbersOf = (id: string | undefined) => floors.filter(f => f.towerId === id).map(f => f.number);
  const targets = towerId === ALL ? projectTowers : projectTowers.filter(t => t.id === towerId);

  const towerPlans = targets.map(t => ({
    tower: t,
    specs: planTowerAreas({ basements: count(tBase, MAX_BASEMENTS), terrace: tTerrace }, numbersOf(t.id)),
  }));
  const towerAdds = towerPlans.reduce((n, p) => n + p.specs.length, 0);

  const podiumSpecs = planPodium({ levels: count(pLevels, MAX_PODIUM), terrace: pTerrace }, numbersOf(podiumBox?.id));

  const clubSpecs = planClubhouse(
    { basements: count(cBase, MAX_BASEMENTS), ground: cGround, above: count(cAbove, MAX_CLUBHOUSE_FLOORS), terrace: cTerrace },
    numbersOf(clubhouse?.id),
  );
  const otherSpecs = planOtherAreas(names, floors.filter(f => f.towerId === other?.id));

  const addName = (raw: string) => {
    const v = raw.trim();
    if (!v || names.some(n => n.toLowerCase() === v.toLowerCase()) || names.length >= MAX_OTHER_AREAS) return;
    setNames(n => [...n, v]);
    setDraft('');
  };

  const canSave = tab === 0 ? towerAdds > 0 : tab === 1 ? cOn && clubSpecs.length > 0 : tab === 2 ? podiumSpecs.length > 0 : otherSpecs.length > 0;

  function save() {
    if (tab === 0) {
      for (const p of towerPlans) for (const f of p.specs) createFloor(p.tower.id, f.number, f.label);
    } else if (tab === 1) {
      const id = clubhouse?.id ?? createTower(projectId, CLUBHOUSE_NAME, 0, 'clubhouse');
      for (const f of clubSpecs) createFloor(id, f.number, f.label);
      setCOn(false);
    } else if (tab === 2) {
      const id = podiumBox?.id ?? createTower(projectId, PODIUM_NAME, 0, 'podium');
      for (const f of podiumSpecs) createFloor(id, f.number, f.label);
    } else {
      const id = other?.id ?? createTower(projectId, OTHER_AREAS_NAME, 0, 'common');
      for (const f of otherSpecs) createFloor(id, f.number, f.label);
      setNames([]);
    }
    onClose();
  }

  const preview = (text: string) => (
    <Box sx={{ px: 1.5, py: 1.25, borderRadius: '10px', backgroundColor: colors.primarySoft }} data-testid="areas-preview">
      <Typography sx={{ fontSize: '0.8125rem', fontWeight: 600, color: colors.textStrong }}>{text}</Typography>
    </Box>
  );

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" slotProps={{ paper: { sx: { borderRadius: '16px', m: { xs: 2, sm: 4 } } } }}>
      <DialogTitle sx={{ fontSize: '1rem', fontWeight: 700, color: colors.textStrong, pb: 0.5 }}>Add Non-Tower Areas</DialogTitle>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{ px: 2, minHeight: 40, '& .MuiTab-root': { textTransform: 'none', fontWeight: 600, minHeight: 40 } }}>
        <Tab label="Tower areas" data-testid="areas-tab-tower" />
        <Tab label="Clubhouse" data-testid="areas-tab-clubhouse" />
        <Tab label="Podium" data-testid="areas-tab-podium" />
        <Tab label="Other areas" data-testid="areas-tab-other" />
      </Tabs>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '16px !important' }}>
        {tab === 0 && (
          <>
            {projectTowers.length === 0 ? (
              <Typography sx={{ fontSize: '0.875rem', color: colors.textMuted }}>Add a tower first. Basements and the terrace belong to a tower.</Typography>
            ) : (
              <>
                <TextField select label="Apply to" value={towerId} onChange={e => setTowerId(e.target.value)} sx={field} data-testid="areas-tower-select">
                  <MenuItem value={ALL}>All towers ({projectTowers.length})</MenuItem>
                  {projectTowers.map(t => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
                </TextField>
                <TextField label="Basement levels" type="number" value={tBase} onChange={e => setTBase(e.target.value)} helperText="Levels below ground" slotProps={{ htmlInput: { min: 0, max: MAX_BASEMENTS } }} sx={field} />
                <FormControlLabel control={<Switch checked={tTerrace} onChange={e => setTTerrace(e.target.checked)} />} label="Tower terrace (each tower has its own)" />
                {preview(towerPlans.length > 1
                  ? `${plural(towerAdds, 'area')} to add across ${plural(towerPlans.length, 'tower')}`
                  : summary(towerPlans[0]?.specs ?? []))}
              </>
            )}
          </>
        )}

        {tab === 1 && (
          <>
            <FormControlLabel control={<Switch checked={cOn} onChange={e => setCOn(e.target.checked)} />} label={clubhouse ? 'Add more clubhouse areas' : 'This project has a clubhouse'} />
            {cOn && (
              <>
                <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
                  <TextField label="Clubhouse basements" type="number" value={cBase} onChange={e => setCBase(e.target.value)} slotProps={{ htmlInput: { min: 0, max: MAX_BASEMENTS } }} sx={field} />
                  <TextField label="Floors above ground" type="number" value={cAbove} onChange={e => setCAbove(e.target.value)} helperText="Floor 1 up to this" slotProps={{ htmlInput: { min: 0, max: MAX_CLUBHOUSE_FLOORS } }} sx={field} />
                </Box>
                <FormControlLabel control={<Switch checked={cGround} onChange={e => setCGround(e.target.checked)} />} label="Has a ground floor" />
                <FormControlLabel control={<Switch checked={cTerrace} onChange={e => setCTerrace(e.target.checked)} />} label="Clubhouse terrace (separate from the tower terraces)" />
                {preview(summary(clubSpecs))}
              </>
            )}
            {clubhouse && (
              <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted }}>
                Already set up: {plural(numbersOf(clubhouse.id).length, 'clubhouse area')}.
              </Typography>
            )}
          </>
        )}

        {tab === 2 && (
          <>
            <TextField label="Podium levels" type="number" value={pLevels} onChange={e => setPLevels(e.target.value)} helperText="Podium 1 up to this" slotProps={{ htmlInput: { min: 0, max: MAX_PODIUM } }} sx={field} />
            <FormControlLabel control={<Switch checked={pTerrace} onChange={e => setPTerrace(e.target.checked)} />} label="Podium terrace" />
            {preview(summary(podiumSpecs))}
            {podiumBox && (
              <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted }}>
                Already set up: {plural(numbersOf(podiumBox.id).length, 'podium area')}.
              </Typography>
            )}
          </>
        )}

        {tab === 3 && (
          <>
            <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted }}>Anything else to track that is not part of a tower or the clubhouse.</Typography>
            <Box sx={{ display: 'flex', gap: 1 }}>
              <TextField
                label="Area name" value={draft} size="small" fullWidth sx={field} placeholder="e.g. Amphitheatre"
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addName(draft); } }}
                slotProps={{ htmlInput: { maxLength: 60, 'data-testid': 'areas-other-input' } }}
              />
              <IconButton onClick={() => addName(draft)} disabled={!draft.trim()} aria-label="Add area" sx={{ borderRadius: '10px', border: `1px solid ${colors.borderLight}` }}><AddRounded /></IconButton>
            </Box>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
              {OTHER_AREA_SUGGESTIONS.filter(s => !names.some(n => n.toLowerCase() === s.toLowerCase())).map(s => (
                <Chip key={s} label={s} size="small" variant="outlined" onClick={() => addName(s)} />
              ))}
            </Box>
            {names.length > 0 && (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }} data-testid="areas-other-list">
                {names.map(n => <Chip key={n} label={n} onDelete={() => setNames(l => l.filter(x => x !== n))} deleteIcon={<CloseRounded />} />)}
              </Box>
            )}
            {preview(names.length === 0 ? 'Pick or type the areas to add' : summary(otherSpecs))}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
        <Button onClick={onClose} sx={{ borderRadius: '8px', textTransform: 'none', color: colors.textMuted }}>Cancel</Button>
        <Button onClick={save} disabled={!canSave} variant="contained" data-testid="areas-save" sx={{ borderRadius: '8px', textTransform: 'none', background: colors.primaryGradient, boxShadow: 'none' }}>Add areas</Button>
      </DialogActions>
    </Dialog>
  );
}
