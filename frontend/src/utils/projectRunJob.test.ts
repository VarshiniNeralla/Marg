import { describe, expect, it } from 'vitest';
import type { BackgroundProjectRun } from '@/services/constructionProgressService';
import { jobProgressPct, splitBackgroundJobs } from './analysisProgress';
import { projectRunPath, projectRunToJob } from './projectRunJob';

const run = (over: Partial<BackgroundProjectRun>): BackgroundProjectRun => ({
  jobId: 'j1', projectId: 'p 1', projectName: 'My Home Vipina', state: 'running',
  floorsTotal: 408, floorsQueued: 8, floorsDone: 2, floorsFailed: 0, ...over,
});

describe('projectRunToJob', () => {
  it('maps the run state onto the job statuses the indicator already understands', () => {
    expect(projectRunToJob(run({ state: 'queued' })).status).toBe('pending');
    expect(projectRunToJob(run({ state: 'running' })).status).toBe('processing');
    expect(projectRunToJob(run({ state: 'completed' })).status).toBe('completed');
    expect(projectRunToJob(run({ state: 'partial' })).status).toBe('completed');
    expect(projectRunToJob(run({ state: 'failed' })).status).toBe('failed');
  });

  it('counts finished floors out of floors queued when no floor has a start time', () => {
    const job = projectRunToJob(run({ floorsDone: 2, floorsFailed: 1, floorsQueued: 8 }));
    expect(job.progressPct).toBe(37.5);
    expect(jobProgressPct(job, Date.now())).toBe(38);
  });

  it('moves while the first floor is still being analysed, instead of sitting at 0%', () => {
    const now = Date.now();
    const started = new Date(now - 120_000).toISOString();
    const job = projectRunToJob(run({
      floorsDone: 0, floorsFailed: 0, floorsQueued: 2, current: { floorId: 'f1', floorName: 'Floor 6', startedAt: started },
    }));
    expect(job.progressPct).toBe(0); // nothing finished yet ...
    const pct = jobProgressPct(job, now);
    expect(pct).toBeGreaterThan(20); // ... but the bar shows the estimate for the floor in progress
    expect(pct).toBeLessThan(50); // one floor of two can never be more than half
    // and it keeps moving as time passes
    expect(jobProgressPct(job, now + 60_000)).toBeGreaterThan(pct);
  });

  it('shows a small starting number right after a floor starts, and adds finished floors on top', () => {
    const now = Date.now();
    const fresh = new Date(now - 2_000).toISOString();
    const first = projectRunToJob(run({ floorsDone: 0, floorsQueued: 4, current: { floorId: 'f1', floorName: 'F1', startedAt: fresh } }));
    expect(jobProgressPct(first, now)).toBeGreaterThan(0);
    const third = projectRunToJob(run({ floorsDone: 2, floorsQueued: 4, current: { floorId: 'f3', floorName: 'F3', startedAt: fresh } }));
    expect(jobProgressPct(third, now)).toBeGreaterThanOrEqual(50);
    expect(jobProgressPct(third, now)).toBeLessThan(75);
  });

  it('carries the start time of the floor in progress', () => {
    const job = projectRunToJob(run({ current: { floorId: 'f1', floorName: 'F1', startedAt: '2026-12-15T10:00:00Z' } }));
    expect(job.currentFloorStartedAt).toBe('2026-12-15T10:00:00Z');
    expect(projectRunToJob(run({ current: null })).currentFloorStartedAt).toBeNull();
  });

  it('never shows 100% before the server says the run is finished', () => {
    const almost = projectRunToJob(run({ floorsDone: 8, floorsQueued: 8, state: 'running' }));
    expect(jobProgressPct(almost, Date.now())).toBe(99);
    expect(jobProgressPct(projectRunToJob(run({ state: 'completed' })), Date.now())).toBe(100);
  });

  it('does not climb past the floors that are finished plus one floor, even for a very slow floor', () => {
    const now = Date.now();
    const ancient = new Date(now - 6 * 3600_000).toISOString();
    const job = projectRunToJob(run({ floorsDone: 1, floorsQueued: 4, current: { floorId: 'f2', floorName: 'F2', startedAt: ancient } }));
    expect(jobProgressPct(job, now)).toBeLessThanOrEqual(48); // (1 + 0.92) / 4
  });

  it('names the project and whether it is the whole project or one tower', () => {
    expect(projectRunToJob(run({})).floorLabel).toBe('My Home Vipina · whole project');
    expect(projectRunToJob(run({ towerId: 't1', towerName: 'T3' })).floorLabel).toBe('My Home Vipina · T3');
  });

  it('keeps a project run apart from a floor run with the same id, and can be dismissed', () => {
    const job = projectRunToJob(run({ state: 'completed' }));
    expect(job.jobId).toBe('project:j1');
    expect(splitBackgroundJobs([job], new Set()).finished).toHaveLength(1);
    expect(splitBackgroundJobs([job], new Set(['project:j1'])).finished).toHaveLength(0);
  });

  it('carries the failure reason', () => {
    const job = projectRunToJob(run({ state: 'failed', errors: [{ floorId: '', message: 'timed out' }] }));
    expect(job.error).toBe('timed out');
  });
});

describe('projectRunPath', () => {
  it('opens the project analysis page for that project', () => {
    expect(projectRunPath('p 1')).toBe('/construction-progress/project-analysis?project=p%201');
  });
});
