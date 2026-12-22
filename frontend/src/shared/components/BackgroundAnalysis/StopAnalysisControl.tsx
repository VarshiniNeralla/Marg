import { useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { StopCircleRounded } from '@mui/icons-material';
import { colors } from '@theme/tokens';
import { constructionProgressService, type BackgroundAnalysisJob } from '@/services/constructionProgressService';

const STOP = '#dc2626';

export type StopPhase = 'idle' | 'confirm' | 'stopping';

interface ViewProps {
  phase: StopPhase;
  /** Whole-project runs keep the floors they already finished; say so before stopping. */
  isProject: boolean;
  error?: string | null;
  onAsk: () => void;
  onConfirm: () => void;
  onKeep: () => void;
}

/** The look of the stop control for each step: a quiet "Stop analysis", then a one-line confirmation. */
export function StopAnalysisView({ phase, isProject, error, onAsk, onConfirm, onKeep }: ViewProps) {
  if (phase === 'idle') {
    return (
      <Box sx={{ mt: 0.75 }}>
        <Button
          size="small"
          onClick={onAsk}
          startIcon={<StopCircleRounded sx={{ fontSize: 16 }} />}
          sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.75rem', borderRadius: '8px', px: 1, color: STOP }}
        >
          Stop analysis
        </Button>
        {error && (
          <Typography role="alert" sx={{ fontSize: '0.6875rem', color: STOP }}>{error}</Typography>
        )}
      </Box>
    );
  }
  return (
    <Box sx={{ mt: 0.75, p: 1, borderRadius: '10px', backgroundColor: 'rgba(220,38,38,0.06)' }}>
      <Typography sx={{ fontSize: '0.75rem', fontWeight: 700, color: colors.ink }}>
        {phase === 'stopping' ? 'Stopping…' : 'Stop this analysis now?'}
      </Typography>
      <Typography sx={{ fontSize: '0.6875rem', color: colors.textMuted, mb: 0.75 }}>
        {isProject
          ? 'The floor in progress is abandoned. Floors already finished keep their results.'
          : 'The floor in progress is abandoned and no new result is saved for this run.'}
      </Typography>
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Button
          size="small"
          disabled={phase === 'stopping'}
          onClick={onConfirm}
          sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.75rem', borderRadius: '8px', px: 1.25, color: '#fff', backgroundColor: STOP, '&:hover': { backgroundColor: '#b91c1c' } }}
        >
          Yes, stop
        </Button>
        <Button
          size="small"
          disabled={phase === 'stopping'}
          onClick={onKeep}
          sx={{ textTransform: 'none', fontWeight: 600, fontSize: '0.75rem', borderRadius: '8px', px: 1, color: colors.textMuted }}
        >
          Keep running
        </Button>
      </Box>
    </Box>
  );
}

/** Stops one running analysis (floor or whole-project) after a one-step confirmation. */
export default function StopAnalysisControl({ job, onStopped }: { job: BackgroundAnalysisJob; onStopped?: () => void }) {
  const [phase, setPhase] = useState<StopPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const isProject = job.kind === 'project';

  const stop = async () => {
    setPhase('stopping');
    setError(null);
    try {
      if (isProject) await constructionProgressService.cancelProjectAnalysis(job.projectId ?? '');
      else await constructionProgressService.cancelFloorAnalysis(job.floorId, job.jobId);
      onStopped?.();
    } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      // 409: it had just finished or was already stopped: refreshing the list shows the truth.
      if (status === 409) onStopped?.();
      else setError('Could not stop the analysis. Please try again.');
      setPhase('idle');
    }
  };

  return (
    <StopAnalysisView
      phase={phase}
      isProject={isProject}
      error={error}
      onAsk={() => setPhase('confirm')}
      onConfirm={stop}
      onKeep={() => setPhase('idle')}
    />
  );
}
