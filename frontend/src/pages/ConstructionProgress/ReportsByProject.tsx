import { useStickyPage, useStickyState } from '@/hooks/useStickyPage';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Chip, IconButton, Pagination, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import { ChevronRightRounded, DeleteOutlineRounded, FolderOpenRounded } from '@mui/icons-material';
import { Link } from 'react-router-dom';
import { colors } from '@theme/tokens';
import { formatDateTime } from '@/utils/dateFormat';
import { pageSlice } from '@/utils/evidenceImages';
import type { ReportProjectGroup } from '@/utils/reportGroups';
import type { FloorSummary } from '@/services/constructionProgressService';

const PAGE_SIZE = 8;
const P = { border: '#e4e7ec', muted: '#6b7280', subtle: '#9ca3af', strong: '#111827', bg: '#f7f8fa' };

function progressColor(pct: number | null): string {
  if (pct == null) return P.subtle;
  if (pct >= 75) return colors.success;
  if (pct >= 40) return colors.warning;
  return colors.danger;
}

function lastAnalysed(value: string | null): string {
  if (!value) return '-';
  const formatted = formatDateTime(value);
  return formatted === '—' ? '-' : formatted;
}

function ProjectReports({ group, onDelete }: { group: ReportProjectGroup; onDelete?: (floor: FloorSummary) => void }) {
  const [towerId, setTowerId] = useStickyState(`reports-tower:${group.projectId}`, 'all');
  const [page, setPage] = useStickyPage(`reports:${group.projectId}`, towerId);

  const rows = useMemo(
    () => group.towers
      .filter(t => towerId === 'all' || t.towerId === towerId)
      .flatMap(t => t.floors),
    [group, towerId],
  );
  const paged = useMemo(() => pageSlice(rows, page, PAGE_SIZE), [rows, page]);
  const first = rows.length ? (paged.page - 1) * PAGE_SIZE + 1 : 0;

  return (
    <Box sx={{ border: `1.5px solid ${P.border}`, borderRadius: '14px', backgroundColor: '#fff', overflow: 'hidden' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 2, py: 1.5, backgroundColor: P.bg, borderBottom: `1px solid ${P.border}` }}>
        <FolderOpenRounded sx={{ fontSize: 20, color: colors.primary }} />
        <Typography sx={{ fontSize: '0.9375rem', fontWeight: 800, color: P.strong }} noWrap>{group.projectName}</Typography>
        <Typography sx={{ fontSize: '0.75rem', color: P.subtle, flex: 1 }} noWrap>
          {group.towers.length} tower{group.towers.length === 1 ? '' : 's'} · {group.floorCount} report{group.floorCount === 1 ? '' : 's'}
        </Typography>
        {group.avgPct != null && (
          <Typography sx={{ fontSize: '0.8125rem', fontWeight: 800, color: progressColor(group.avgPct) }}>
            avg {Math.round(group.avgPct)}%
          </Typography>
        )}
      </Box>

      {group.towers.length > 1 && (
        <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', px: 2, pt: 1.5 }} role="group" aria-label={`Filter ${group.projectName} reports by tower`}>
          <Chip
            size="small" clickable label={`All towers (${group.floorCount})`} onClick={() => setTowerId('all')}
            color={towerId === 'all' ? 'primary' : 'default'} variant={towerId === 'all' ? 'filled' : 'outlined'}
            sx={{ fontWeight: 600 }}
          />
          {group.towers.map(t => (
            <Chip
              key={t.towerId} size="small" clickable label={`${t.towerName} (${t.floors.length})`} onClick={() => setTowerId(t.towerId)}
              color={towerId === t.towerId ? 'primary' : 'default'} variant={towerId === t.towerId ? 'filled' : 'outlined'}
              sx={{ fontWeight: 600 }}
            />
          ))}
        </Box>
      )}

      <TableContainer sx={{ mt: 1 }}>
        <Table size="small" aria-label={`${group.projectName} progress reports`}>
          <TableHead>
            <TableRow>
              {['Tower', 'Floor', 'Progress', 'Status', 'Last analysed', ''].map((h, i) => (
                <TableCell
                  key={h || 'actions'}
                  sx={{
                    fontWeight: 700, color: P.muted, fontSize: '0.75rem',
                    display: i === 4 ? { xs: 'none', md: 'table-cell' } : undefined,
                  }}
                >
                  {h}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {paged.rows.map(f => {
              const pct = f.overallProgressPct;
              const completed = f.overallStatus === 'completed';
              return (
                <TableRow key={f.floorId} hover>
                  <TableCell sx={{ fontSize: '0.8125rem', color: P.muted }}>{f.towerName}</TableCell>
                  <TableCell sx={{ fontSize: '0.875rem', fontWeight: 700, color: P.strong }}>{f.floorName || 'Floor'}</TableCell>
                  <TableCell sx={{ minWidth: 140 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Box sx={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: '#eef0f4', overflow: 'hidden', minWidth: 60 }}>
                        <Box sx={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%`, height: '100%', backgroundColor: progressColor(pct) }} />
                      </Box>
                      <Typography sx={{ fontSize: '0.8125rem', fontWeight: 800, width: 38, textAlign: 'right', color: progressColor(pct) }}>
                        {pct != null ? `${Math.round(pct)}%` : '-'}
                      </Typography>
                    </Box>
                  </TableCell>
                  <TableCell>
                    <Chip
                      size="small" label={completed ? 'Completed' : 'In progress'}
                      sx={{
                        fontWeight: 700, fontSize: '0.6875rem',
                        color: completed ? colors.success : colors.warning,
                        backgroundColor: completed ? colors.successBg : colors.warningBg,
                      }}
                    />
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' }, fontSize: '0.8125rem', color: P.muted }}>
                    {lastAnalysed(f.analysedAt ?? null)}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    <Button
                      component={Link} to={`/construction-progress/${f.floorId}`} size="small" variant="outlined"
                      endIcon={<ChevronRightRounded sx={{ fontSize: 16 }} />} data-testid="open-report"
                      sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '8px' }}
                    >
                      Open
                    </Button>
                    {onDelete && (
                      <IconButton
                        size="small" aria-label="Delete progress reports" onClick={() => onDelete(f)}
                        sx={{ ml: 0.5, color: P.subtle, '&:hover': { color: colors.danger, backgroundColor: `${colors.danger}0f` } }}
                      >
                        <DeleteOutlineRounded sx={{ fontSize: 19 }} />
                      </IconButton>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>

      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, px: 2, py: 1.25, borderTop: `1px solid ${P.border}` }}>
        <Typography data-testid="reports-range" sx={{ fontSize: '0.8125rem', color: P.muted }}>
          Showing {first}-{first ? first + paged.rows.length - 1 : 0} of {rows.length} report{rows.length === 1 ? '' : 's'}
        </Typography>
        {paged.pages > 1 && (
          <Pagination
            count={paged.pages} page={paged.page} onChange={(_e, p) => setPage(p)}
            color="primary" shape="rounded" size="small" siblingCount={1} boundaryCount={1}
          />
        )}
      </Box>
    </Box>
  );
}

/** Previous reports: one card per project, a tower filter, and a paginated floor table. */
export default function ReportsByProject({
  groups, onDelete,
}: {
  groups: ReportProjectGroup[];
  onDelete?: (floor: FloorSummary) => void;
}) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {groups.map(g => <ProjectReports key={g.projectId} group={g} onDelete={onDelete} />)}
    </Box>
  );
}
