import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Chip, MenuItem, Pagination, Select, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import { ApartmentRounded } from '@mui/icons-material';
import {
  capturedTowerNames, formatVisit, groupCapturedFloors, type CapturedFloorRow,
} from '@/utils/capturedFloors';
import type { MockCapture } from '@/data/mockData';

const P = {
  border: '#e4e7ec', muted: '#6b7280', subtle: '#9ca3af', strong: '#111827', body: '#374151',
  blue: '#2563eb', blueSoft: 'rgba(37,99,235,0.08)', headBg: '#f9fafb',
};

export const CAPTURED_FLOORS_PAGE_SIZE = 8;

const headCell = {
  fontSize: '0.6875rem', fontWeight: 700, color: P.muted, textTransform: 'uppercase' as const,
  letterSpacing: '0.04em', py: 1.1, backgroundColor: P.headBg, borderBottom: `1px solid ${P.border}`, whiteSpace: 'nowrap' as const,
};
const bodyCell = { fontSize: '0.8125rem', color: P.body, py: 1.15, borderBottom: `1px solid ${P.border}` };

interface Props {
  captures?: readonly MockCapture[];
  /** Ready-made rows, used instead of `captures` where the photos themselves are not loaded. */
  rows?: CapturedFloorRow[];
  loading?: boolean;
  /** Heading; managers and admins see everyone's captures, engineers see their own. */
  title?: string;
}

/** Which towers and floors the engineer has already captured, with photo counts and the last visit time. */
export default function CapturedFloorsPanel({ captures, rows: given, loading, title = 'Captured towers and floors' }: Props) {
  const rows = useMemo(() => given ?? groupCapturedFloors(captures ?? []), [given, captures]);
  const projects = useMemo(() => {
    const byId = new Map<string, string>();
    for (const r of rows) if (!byId.has(r.projectId)) byId.set(r.projectId, r.projectName || 'Project');
    return [...byId.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);
  const showProject = projects.length > 1;
  const [project, setProject] = useState('all');
  const [tower, setTower] = useState('all');
  const [page, setPage] = useState(1);

  const inProject = useMemo(
    () => (project === 'all' ? rows : rows.filter(r => r.projectId === project)),
    [rows, project],
  );
  // Tower names repeat across projects, so the tower list follows the chosen project.
  const towers = useMemo(() => capturedTowerNames(inProject), [inProject]);
  const shown: CapturedFloorRow[] = useMemo(
    () => (tower === 'all' ? inProject : inProject.filter(r => r.towerName === tower)),
    [inProject, tower],
  );
  const pages = Math.max(1, Math.ceil(shown.length / CAPTURED_FLOORS_PAGE_SIZE));
  const current = Math.min(page, pages);
  const pageRows = shown.slice((current - 1) * CAPTURED_FLOORS_PAGE_SIZE, current * CAPTURED_FLOORS_PAGE_SIZE);
  const photoTotal = shown.reduce((n, r) => n + r.captureCount, 0);

  useEffect(() => { setPage(1); }, [tower, project]);
  // A project or tower that no longer has captures (data reloaded, or another project chosen) must not leave
  // a filter stuck on an empty list.
  useEffect(() => { if (project !== 'all' && !projects.some(p => p.id === project)) setProject('all'); }, [projects, project]);
  useEffect(() => { if (tower !== 'all' && !towers.includes(tower)) setTower('all'); }, [towers, tower]);

  return (
    <Box data-testid="captured-floors" sx={{ borderRadius: '16px', border: `1px solid ${P.border}`, backgroundColor: '#fff', overflow: 'hidden', mb: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, flexWrap: 'wrap', px: 2.5, py: 2, borderBottom: `1px solid ${P.border}` }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
          <Box sx={{ width: 36, height: 36, borderRadius: '10px', backgroundColor: P.blueSoft, color: P.blue, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <ApartmentRounded sx={{ fontSize: 19 }} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700, color: P.strong, letterSpacing: '-0.01em' }}>{title}</Typography>
            <Typography sx={{ fontSize: '0.75rem', color: P.muted }}>
              {loading ? 'Loading…' : `${shown.length} floor${shown.length === 1 ? '' : 's'} · ${photoTotal.toLocaleString('en-IN')} photo${photoTotal === 1 ? '' : 's'}`}
            </Typography>
          </Box>
        </Box>
        {(showProject || towers.length > 1) && (
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            {showProject && (
              <Select
                size="small" value={project} onChange={e => { setProject(String(e.target.value)); setTower('all'); }}
                inputProps={{ 'aria-label': 'Filter by project' }}
                sx={{ minWidth: 160, maxWidth: 220, fontSize: '0.8125rem', borderRadius: '10px', '& .MuiSelect-select': { py: 0.9 } }}
              >
                <MenuItem value="all" sx={{ fontSize: '0.8125rem' }}>All projects</MenuItem>
                {projects.map(p => <MenuItem key={p.id} value={p.id} sx={{ fontSize: '0.8125rem' }}>{p.name}</MenuItem>)}
              </Select>
            )}
            {towers.length > 1 && (
              <Select
                size="small" value={tower} onChange={e => setTower(String(e.target.value))}
                inputProps={{ 'aria-label': 'Filter by tower' }}
                sx={{ minWidth: 140, fontSize: '0.8125rem', borderRadius: '10px', '& .MuiSelect-select': { py: 0.9 } }}
              >
                <MenuItem value="all" sx={{ fontSize: '0.8125rem' }}>All towers</MenuItem>
                {towers.map(t => <MenuItem key={t} value={t} sx={{ fontSize: '0.8125rem' }}>{t}</MenuItem>)}
              </Select>
            )}
          </Box>
        )}
      </Box>

      {shown.length === 0 ? (
        <Box sx={{ px: 2.5, py: 4, textAlign: 'center' }}>
          <Typography sx={{ fontSize: '0.875rem', fontWeight: 600, color: P.strong }}>
            {loading ? 'Loading your captures…' : 'No floors captured yet'}
          </Typography>
          {!loading && (
            <Typography sx={{ fontSize: '0.8125rem', color: P.muted, mt: 0.5 }}>
              Floors appear here after you upload their first capture.
            </Typography>
          )}
        </Box>
      ) : (
        <>
          <TableContainer>
            <Table size="small" sx={{ tableLayout: 'auto' }}>
              <TableHead>
                <TableRow>
                  <TableCell sx={headCell}>Tower</TableCell>
                  <TableCell sx={headCell}>Floor</TableCell>
                  <TableCell sx={headCell} align="right">Captures</TableCell>
                  <TableCell sx={{ ...headCell, display: { xs: 'none', sm: 'table-cell' } }} align="right">Visits</TableCell>
                  <TableCell sx={headCell}>Last visit</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {pageRows.map(r => (
                  <TableRow key={r.key} hover sx={{ '&:last-child td': { borderBottom: 0 } }}>
                    <TableCell sx={{ ...bodyCell, fontWeight: 600, color: P.strong }}>
                      {r.towerName}
                      {showProject && <Typography component="span" sx={{ display: 'block', fontSize: '0.6875rem', fontWeight: 500, color: P.subtle }}>{r.projectName}</Typography>}
                    </TableCell>
                    <TableCell sx={bodyCell}>{r.floorLabel}</TableCell>
                    <TableCell sx={{ ...bodyCell, fontWeight: 700, color: P.strong, fontVariantNumeric: 'tabular-nums' }} align="right">{r.captureCount}</TableCell>
                    <TableCell sx={{ ...bodyCell, display: { xs: 'none', sm: 'table-cell' }, fontVariantNumeric: 'tabular-nums' }} align="right">
                      {r.visitCount > 1 ? <Chip size="small" label={`${r.visitCount} days`} sx={{ height: 20, fontSize: '0.6875rem', fontWeight: 600 }} /> : r.visitCount || '-'}
                    </TableCell>
                    <TableCell sx={{ ...bodyCell, whiteSpace: 'nowrap' }}>{formatVisit(r.lastVisitMs)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          {pages > 1 && (
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', px: 2.5, py: 1.5, borderTop: `1px solid ${P.border}` }}>
              <Typography sx={{ fontSize: '0.75rem', color: P.muted }}>
                Showing {(current - 1) * CAPTURED_FLOORS_PAGE_SIZE + 1}-{Math.min(current * CAPTURED_FLOORS_PAGE_SIZE, shown.length)} of {shown.length}
              </Typography>
              <Pagination size="small" count={pages} page={current} onChange={(_, p) => setPage(p)} shape="rounded" color="primary" />
            </Box>
          )}
        </>
      )}
    </Box>
  );
}
