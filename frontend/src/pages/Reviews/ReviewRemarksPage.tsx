import { useStickyPage, useStickyState } from '@/hooks/useStickyPage';
import React, { useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, MenuItem, Pagination, Select, Typography } from '@mui/material';
import { CheckCircleRounded, OpenInNewRounded, RateReviewRounded, RadioButtonUncheckedRounded } from '@mui/icons-material';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { colors } from '@theme/tokens';
import { formatDateTime } from '@/utils/dateFormat';
import { reviewNoteService, type RemarkStatus, type ReviewRemark } from '@/services/reviewNoteService';
import { REMARKS_PAGE_SIZE, STATUS_OPTIONS, markColors, markText, rangeText, remarkPath, remarkPlace } from '@/utils/reviewRemarks';

const P = { border: '#e4e7ec', muted: '#6b7280', strong: '#111827' };

function RemarkRow({ note }: { note: ReviewRemark }) {
  const marks = markText(note.shapeCount);
  return (
    <Box
      data-testid="remark-row"
      sx={{
        display: 'grid', gap: { xs: 1, sm: 2 }, p: 1.75, alignItems: 'start',
        gridTemplateColumns: { xs: '32px minmax(0, 1fr)', sm: '32px minmax(0, 1fr) auto' },
        borderBottom: `1px solid ${P.border}`, '&:last-of-type': { borderBottom: 'none' },
      }}
    >
      {note.resolved
        ? <CheckCircleRounded sx={{ color: colors.success, mt: 0.25 }} aria-label="Done" />
        : <RadioButtonUncheckedRounded sx={{ color: '#f59e0b', mt: 0.25 }} aria-label="Still to do" />}
      <Box sx={{ minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700, color: P.strong }}>{note.tour.roomName}</Typography>
          <Chip
            size="small" label={note.resolved ? 'Done' : 'Still to do'}
            sx={{
              height: 20, fontSize: '0.6875rem', fontWeight: 700,
              color: note.resolved ? colors.success : '#b45309',
              backgroundColor: note.resolved ? 'rgba(22,163,74,0.1)' : 'rgba(245,158,11,0.14)',
            }}
          />
        </Box>
        <Typography sx={{ fontSize: '0.8125rem', color: P.muted }}>{remarkPlace(note.tour)}</Typography>
        {note.text && (
          <Typography sx={{ fontSize: '0.875rem', color: P.strong, mt: 0.75, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {note.text}
          </Typography>
        )}
        {marks && (
          <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, mt: 0.75 }} data-testid="remark-marks">
            <Box sx={{ display: 'inline-flex', gap: 0.5 }}>
              {markColors(note).map(c => (
                <Box key={c} sx={{ width: 10, height: 10, borderRadius: '50%', backgroundColor: c, border: '1px solid rgba(15,23,42,0.35)' }} />
              ))}
            </Box>
            <Typography sx={{ fontSize: '0.75rem', fontWeight: 600, color: P.muted }}>{marks}</Typography>
          </Box>
        )}
        <Typography sx={{ fontSize: '0.75rem', color: P.muted, mt: 0.75 }}>
          {note.createdByName ? `${note.createdByName} · ` : ''}{formatDateTime(note.createdAt)}
          {note.capturedAt ? ` · Photo from ${formatDateTime(note.capturedAt)}` : ''}
        </Typography>
      </Box>
      <Button
        component={Link} to={remarkPath(note)} state={{ from: '/review-remarks', fromLabel: 'Reviews' }} size="small" variant="outlined" startIcon={<OpenInNewRounded />}
        aria-label={`View ${note.tour.roomName} on the photo`}
        sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '8px', gridColumn: { xs: '2', sm: 'auto' }, justifySelf: 'start' }}
      >
        View on photo
      </Button>
    </Box>
  );
}

/**
 * The Reviews tab for admins and field engineers: what the manager wrote and drew on the 360 photos, in one list.
 * Read-only. Opening a remark goes to the tour on that exact photo; nothing here changes a tour or a photo.
 */
export default function ReviewRemarksPage() {
  const [status, setStatus] = useStickyState<RemarkStatus>('remarks-status', 'open');
  const [page, setPage] = useStickyPage('remarks', status);
  const { data, isLoading, isError, isFetching } = useQuery({
    queryKey: ['review-remarks', status, page],
    queryFn: () => reviewNoteService.listRemarks({ status, page, pageSize: REMARKS_PAGE_SIZE }),
    staleTime: 15_000,
    placeholderData: prev => prev,
  });

  return (
    <Box sx={{ maxWidth: 900, mx: 'auto' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mb: 0.5 }}>
        <Box sx={{ width: 40, height: 40, borderRadius: '12px', backgroundColor: colors.primarySoft, color: colors.primary, display: 'grid', placeItems: 'center' }}>
          <RateReviewRounded />
        </Box>
        <Typography
          sx={{
            fontFamily: '"Google Sans Flex","Google Sans",Inter,sans-serif', fontSize: { xs: '1.75rem', md: '2.25rem' },
            fontWeight: 800, color: colors.textStrong, letterSpacing: '-0.05em', lineHeight: 1.05,
          }}
        >
          Reviews
        </Typography>
      </Box>
      <Typography sx={{ fontSize: '0.875rem', color: P.muted, mb: 2.5 }}>
        Remarks and marked-up photos from the manager. Open one to see it on the 360 photo.
      </Typography>

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
        <Typography component="label" id="remarks-show" sx={{ fontSize: '0.8125rem', color: P.muted }}>Show</Typography>
        <Select
          size="small" value={status} labelId="remarks-show" inputProps={{ 'aria-label': 'Show' }}
          onChange={e => { setStatus(e.target.value as RemarkStatus); }}
          sx={{ minWidth: 190, borderRadius: '10px', fontSize: '0.875rem' }}
        >
          {STATUS_OPTIONS.map(o => (
            <MenuItem key={o.value} value={o.value}>{o.label}{data ? ` (${data.counts[o.value] ?? 0})` : ''}</MenuItem>
          ))}
        </Select>
        {isFetching && !isLoading && <CircularProgress size={16} />}
      </Box>

      {isError && <Alert severity="error" sx={{ mb: 2 }}>Could not load the reviews. Please try again.</Alert>}

      <Box sx={{ border: `1.5px solid ${P.border}`, borderRadius: '14px', backgroundColor: '#fff', overflow: 'hidden', minHeight: 100 }}>
        {isLoading && <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}><CircularProgress size={26} /></Box>}
        {data && data.items.length === 0 && (
          <Box sx={{ textAlign: 'center', py: 6, px: 2 }} data-testid="remarks-empty">
            <Typography sx={{ fontWeight: 700, color: P.strong }}>
              {data.counts.all === 0 ? 'No review remarks yet' : status === 'open' ? 'Nothing left to do' : 'Nothing here'}
            </Typography>
            <Typography sx={{ fontSize: '0.8125rem', color: P.muted, mt: 0.5 }}>
              When the manager reviews a tour and writes a remark or marks the photo, it shows up here.
            </Typography>
          </Box>
        )}
        {data?.items.map(n => <RemarkRow key={n.id} note={n} />)}
      </Box>

      {data && data.total > 0 && (
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mt: 2, flexWrap: 'wrap' }}>
          <Typography sx={{ fontSize: '0.8125rem', color: P.muted }} data-testid="remarks-range">
            {rangeText(data.page, data.pageSize, data.total)}
          </Typography>
          {data.pages > 1 && <Pagination count={data.pages} page={data.page} onChange={(_, p) => setPage(p)} shape="rounded" size="small" />}
        </Box>
      )}
    </Box>
  );
}
