import { parseServerTime } from './notificationTime';

/**
 * Shared by the floor-analysis overlay and the app-wide "analysis running" indicator.
 *
 * The backend reports only a status (pending / processing / completed / failed), not a real
 * percentage, so progress here is an ESTIMATE driven by elapsed time. It never reaches 100%
 * until the server says the job is done, and the UI labels it as an estimate.
 */

export type AnalysisJobStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface TimedJob {
  status: AnalysisJobStatus;
  startedAt?: string | null;
  createdAt?: string | null;
  /** A real percentage when the server reports one (whole-project runs); otherwise progress is estimated. */
  progressPct?: number | null;
  /** Whole-project runs: floors finished of floors queued, and when the current floor started. */
  floorsDone?: number;
  floorsQueued?: number;
  currentFloorStartedAt?: string | null;
}

/** Soft stage labels: elapsed time picks which hint to show. */
export function analysisStageLabel(elapsedSec: number): string {
  if (elapsedSec < 25) return 'Reading floor plan & mapping rooms…';
  if (elapsedSec < 70) return 'Scoring captures against finishing works…';
  if (elapsedSec < 150) return 'Building room heatmap & flat summaries…';
  return 'Finalizing progress report — almost done…';
}

export function formatElapsed(elapsedSec: number): string {
  const m = Math.floor(elapsedSec / 60);
  const s = elapsedSec % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}

/** Keeps moving while we wait; asymptotes toward ~92% so it never looks "done" before the server says so. */
export function softProgressPct(elapsedSec: number): number {
  return Math.min(92, Math.round(8 + 84 * (1 - Math.exp(-Math.max(0, elapsedSec) / 90))));
}

export function isActiveStatus(status: AnalysisJobStatus): boolean {
  return status === 'pending' || status === 'processing';
}

/** Seconds since the job started (or was queued, if it has not started yet). */
export function jobElapsedSec(job: Pick<TimedJob, 'startedAt' | 'createdAt'>, nowMs: number): number {
  const t = parseServerTime(job.startedAt) ?? parseServerTime(job.createdAt);
  if (t === null) return 0;
  return Math.max(0, Math.floor((nowMs - t) / 1000));
}

/**
 * Whole-project run progress: floors finished, plus an estimated share of the floor being analysed.
 * Each floor takes a few minutes and the server only reports it once it is finished, so without the
 * estimate the bar would sit at 0% until the first floor completes. Never reaches 100 on its own.
 */
export function projectRunPct(
  floorsDone: number,
  floorsQueued: number,
  currentFloorStartedAt: string | null | undefined,
  nowMs: number,
): number {
  if (!(floorsQueued > 0)) return 0;
  const finished = Math.max(0, Math.min(floorsQueued, floorsDone));
  const start = parseServerTime(currentFloorStartedAt);
  const inFloor = finished < floorsQueued && start !== null
    ? softProgressPct(Math.max(0, Math.floor((nowMs - start) / 1000))) / 100
    : 0;
  return Math.max(0, Math.min(99, Math.round(((finished + inFloor) / floorsQueued) * 100)));
}

/** Estimated progress for any job: 100 when completed, the soft estimate while running. */
export function jobProgressPct(job: TimedJob, nowMs: number): number {
  if (job.status === 'completed') return 100;
  if (typeof job.floorsQueued === 'number' && job.floorsQueued > 0 && typeof job.floorsDone === 'number') {
    return projectRunPct(job.floorsDone, job.floorsQueued, job.currentFloorStartedAt, nowMs);
  }
  if (typeof job.progressPct === 'number') return Math.max(0, Math.min(99, Math.round(job.progressPct)));
  return softProgressPct(jobElapsedSec(job, nowMs));
}

/** Splits jobs into what is still running and what finished and has not been dismissed. */
export function splitBackgroundJobs<T extends { jobId: string; status: AnalysisJobStatus }>(
  jobs: readonly T[],
  dismissed: ReadonlySet<string>,
): { active: T[]; finished: T[] } {
  return {
    active: jobs.filter(j => isActiveStatus(j.status)),
    finished: jobs.filter(j => !isActiveStatus(j.status) && !dismissed.has(j.jobId)),
  };
}
