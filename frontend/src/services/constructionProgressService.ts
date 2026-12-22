import apiClient from './apiClient';
import type { ApiResponse } from '@/types/dto';
import { analysisSourceParam, normalizeAnalysisSource, type AnalysisSource } from '@/utils/analysisSource';

export type ActivitySection = 'flat' | 'common';

export interface ActivityDefinition {
  activityId: string;
  name: string;
  section: ActivitySection;
  sequenceIndex: number;
}

// A construction manager wants "is this done or not", not five shades of
// maybe — "completed" requires near-total, visible confirmation, everything
// short of that (but genuinely observed) is "in_progress".
// not_assessed = the relevant room has not been captured yet (shown as "Awaiting Capture"; not counted, not incomplete).
// no_evidence = applicable area photographed but no work evidence found.
// not_observable = cannot be scored from photos (concealed / document-only).
export type ActivityStatus =
  | 'no_evidence'
  | 'not_assessed'
  | 'not_observable'
  | 'in_progress'
  | 'completed';

/** Server-owned assessment wording. unable_to_determine means UNKNOWN (never 0%). */
export type AssessmentStatus =
  | 'not_started'
  | 'in_progress'
  | 'mostly_complete'
  | 'completed'
  | 'unable_to_determine';

export type DetectionType = 'direct' | 'inferred' | 'mixed' | 'manual';

export type ScopeStatus =
  | 'completed'
  | 'in_progress'
  | 'not_started'
  | 'awaiting_evidence'
  | 'no_photos';

export interface EvidenceDetail {
  captureId: string;
  role: 'direct' | 'inferred';
  flatName: string;
  roomName: string;
  views: string[];
  capturedAt: string | null;
  confidencePct: number;
}

export interface ActivityAssessment {
  activityId: string;
  name: string;
  section: ActivitySection;
  sequenceIndex: number;
  status: ActivityStatus;
  completionPct: number;
  confidencePct: number;
  evidenceCaptureIds: string[];
  assessmentStatus?: AssessmentStatus;
  detectionType?: DetectionType;
  coveragePct?: number;
  reviewRequired?: boolean;
  reviewReason?: string;
  evidenceDetails?: EvidenceDetail[];
}

export type RoomHeatmapState = 'no_images' | 'uploaded' | 'in_progress' | 'completed';

export interface HeatmapPoint { x: number; y: number; }

export interface RoomHeatmapEntry {
  flatName: string;
  roomName: string;
  polygon: HeatmapPoint[];
  state: RoomHeatmapState;
  capturesCount: number;
}

/** Pin positions frozen at analysis time — keeps markers aligned with boxes. */
export interface HeatmapPinMarker {
  pinId: string;
  sequenceNumber: number;
  x: number;
  y: number;
  flatName: string;
  roomName: string;
  state: RoomHeatmapState;
  capturesCount: number;
}

export interface RoomActivityAssessment {
  activityId: string;
  activityName: string;
  completionPct: number;
  confidencePct: number;
  evidenceCaptureIds: string[];
  /** Short assessor rationale when present (T7). */
  evidence?: string;
  /** Optional per-room status; used to exclude not_observable from averages. */
  status?: ActivityStatus;
  assessmentStatus?: AssessmentStatus;
  detectionType?: 'direct' | 'inferred' | 'manual';
  visualIndicatorsFound?: string[];
  visualIndicatorsMissing?: string[];
  explanation?: string;
  reviewRequired?: boolean;
  reviewReason?: string;
  evidenceDetails?: EvidenceDetail[];
  /** Activity id this was inferred from (a later activity that implies it). */
  inferredFrom?: string;
  lastCapturedAt?: string | null;
  /** Manager override bookkeeping. */
  aiCompletionPct?: number | null;
  override?: ActivityOverride;
  aiDisagrees?: boolean;
}

export interface ActivityOverride {
  pct: number;
  verdict: string;
  reason: string;
  by: string;
  at: string;
  aiPct: number | null;
}

export interface RoomProgress {
  roomName: string;
  // True only when EVERY activity confirmed in this room individually
  // reached the completion threshold — a room with zero confirmed
  // activities is never "complete".
  isComplete: boolean;
  activities: RoomActivityAssessment[];
  /** Pins attributed to this room at analysis time (sequence numbers). */
  pinNumbers?: number[];
  /** Captures resolved into this room — drives coverage UI independently of AI scores. */
  capturesCount?: number;
  progressPct?: number;
  estimatePct?: number | null;
  coveragePct?: number;
  observedActivities?: number;
  applicableActivities?: number;
  scopeStatus?: ScopeStatus;
  reviewRequired?: boolean;
  lastInspection?: string | null;
}

export interface FlatProgress {
  flatName: string;
  // v4.4: work progress over photographed rooms; 100% only when all required
  // roster rooms are photographed and complete.
  completionPct: number;
  roomsComplete: number;
  roomsTotal: number;
  roomsRequired?: number;
  roomsPhotographed?: number;
  isFullyComplete?: boolean;
  rooms: RoomProgress[];
  /** Progress of the work that WAS observed. */
  estimatePct?: number | null;
  /** Share of applicable activity-checks that were observed. */
  coveragePct?: number;
  scopeStatus?: ScopeStatus;
  reviewRequired?: boolean;
  lastInspection?: string | null;
}

/** Server rollup for all flats (flatFinishing) or the common area (commonFinishing); may be {} on old data. */
export interface FinishingSummary {
  progressPct?: number;
  estimatePct?: number | null;
  coveragePct?: number;
  total?: number;
  completed?: number;
  inProgress?: number;
  awaitingEvidence?: number;
  /** Floors with photos but no analysis yet. */
  notAnalysed?: number;
  notStarted?: number;
}

export interface SummaryCards {
  roomsCompleted: number;
  roomsInProgress: number;
  roomsNotStarted: number;
  activitiesCompleted: number;
  activitiesInProgress: number;
  activitiesNotStarted: number;
  /** Explicit not-assessed count (no relevant area captured). */
  activitiesNotAssessed?: number;
  activitiesNotObservable?: number;
  imagesAnalyzed: number;
  lastInspection: string | null;
  avgConfidencePct: number;
  /** Rooms with ≥1 usable capture ÷ roster rooms — sibling of overall progress. */
  coveragePct?: number;
}

export interface FloorProgressSnapshot {
  snapshotId: string;
  projectId: string;
  projectName: string;
  towerId: string;
  towerName: string;
  floorId: string;
  floorName: string;
  floorPlanId: string;
  floorPlanImageUrl: string;
  snapshotDate: string;
  overallProgressPct: number;
  overallConfidencePct: number;
  overallStatus: ActivityStatus;
  imagesAnalyzedCount: number;
  /** Which photos this report was made from. Older reports have no value: they used the capture gallery. */
  imageSource?: 'captures' | 'tours';
  activities: ActivityAssessment[];
  roomHeatmap: RoomHeatmapEntry[];
  /** Present on snapshots created after pin/box alignment fix. */
  heatmapPins?: HeatmapPinMarker[];
  flatProgress: FlatProgress[];
  flatFinishing?: FinishingSummary;
  commonFinishing?: FinishingSummary;
  summaryCards: SummaryCards;
  executiveSummary: string;
  model: string;
  createdAt: string;
  /** Activity ids the AI was asked about. Missing on old snapshots = every core activity. */
  activityScope?: string[];
  /** True when the floor's activity list was edited after this analysis ran. */
  scopeChangedSinceAnalysis?: boolean;
}

export interface FloorSummary {
  floorId: string;
  projectId: string;
  projectName: string;
  towerId: string;
  towerName: string;
  floorName: string;
  overallProgressPct: number | null;
  overallStatus: ActivityStatus | null;
  /** Date of the newest photo that was scored. Not the time the analysis ran. */
  lastInspection: string | null;
  /** When the analysis ran (the report's snapshot time). */
  analysedAt?: string | null;
  analyzed: boolean;
}

export interface TimelinePoint {
  snapshotId: string;
  snapshotDate: string;
  overallProgressPct: number;
}

export interface FloorComparison {
  before: FloorProgressSnapshot;
  after: FloorProgressSnapshot;
  progressDelta: number;
  newlyCompletedActivities: string[];
}

export type RoomCorrectVerdict = 'yes' | 'no';
export type ProgressMappingVerdict = 'correct' | 'mostly_correct' | 'wrong';

export interface ActivityCorrection {
  activityId: string;
  verdict: 'correct' | 'wrong';
  /** Reviewer's estimate of the true completion %. */
  correctPercentage?: number;
  /** Why the reviewer marked this activity correct/wrong. */
  note?: string;
  /** Optional short tag for what went wrong (see REASON_CODES in utils/reviewPayload). */
  reasonCode?: string;
}

/** Per-pin room-mapping judgment when multiple pins fall in one room. */
export interface PinRoomVerdict {
  pinNumber: number;
  roomCorrect: RoomCorrectVerdict;
  actualRoom?: string;
}

export interface ProgressReviewCreate {
  snapshotId: string;
  floorId: string;
  flatName: string;
  roomName: string;
  pinNumbers?: number[];
  roomCorrect: RoomCorrectVerdict;
  actualRoom?: string;
  /** When present, room-ID accuracy is scored per pin instead of per room. */
  pinRoomVerdicts?: PinRoomVerdict[];
  progressVerdict: ProgressMappingVerdict;
  activityCorrections?: ActivityCorrection[];
  note?: string;
}

export interface ProgressReview extends ProgressReviewCreate {
  reviewId: string;
  orgId: string;
  reviewedBy: string;
  model: string;
  promptVersion: string;
  rigVersion: number | null;
  createdAt: string;
}

export interface ProgressReviewVersionSummary {
  promptVersion: string;
  rigVersion: number | null;
  reviewCount: number;
  roomIdentificationAccuracyPct: number | null;
  roomCorrectYes: number;
  roomCorrectNo: number;
  progressMapping: {
    correct: number;
    mostly_correct: number;
    wrong: number;
    accuracyPct: number | null;
  };
  activityWrongCounts: Record<string, number>;
}

export interface ProgressReviewSummary {
  floorId: string | null;
  totalReviews: number;
  byVersion: ProgressReviewVersionSummary[];
}

export type AnalyzeJobStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface AnalyzeJob {
  jobId: string;
  floorId: string;
  status: AnalyzeJobStatus;
  snapshotId?: string | null;
  error?: string | null;
  createdAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  updatedAt?: string | null;
  /** True when the user chose "Run in background": the server notifies when it finishes. */
  runInBackground?: boolean;
  /** "Project · Tower · Floor", resolved by the server when the analysis is queued. */
  floorLabel?: string | null;
  overallProgressPct?: number | null;
}

/** A background analysis as listed for the app-wide status indicator. */
export interface BackgroundAnalysisJob extends AnalyzeJob {
  startedByName?: string | null;
  /** Set for a whole-project (or whole-tower) run; floor runs leave it unset. */
  kind?: 'project';
  projectId?: string;
  /** Real progress when the server knows it (project runs): floors finished of floors queued. */
  progressPct?: number | null;
  floorsDone?: number;
  floorsQueued?: number;
  /** The floor a project run is on right now. */
  currentFloorName?: string | null;
  /** When the run started the floor it is on now; drives the estimate between floor completions. */
  currentFloorStartedAt?: string | null;
}

// ── Activity scope (which core activities the AI assesses on a floor) ────────

export type ScopeApplyTo = 'floor' | 'tower' | 'project';

export interface ScopeCatalogItem {
  activityId: string;
  name: string;
  section: ActivitySection;
  description?: string;
  applicableRooms?: string[];
  core?: boolean;
}

export interface FloorScope {
  floorId: string;
  /** The floor's tower and project, so a tower or project analysis can start right after saving. */
  towerId?: string;
  projectId?: string;
  activityIds: string[];
  /** True when nobody has edited the list (everything is ticked). */
  isDefault: boolean;
  updatedAt?: string | null;
  updatedBy?: string | null;
  catalog: ScopeCatalogItem[];
}

// ── Project-wide analysis ────────────────────────────────────────────────────

export type ProjectRunState = 'queued' | 'running' | 'completed' | 'failed' | 'partial' | 'cancelled';

export interface ProjectRunStatus {
  jobId?: string;
  /** Set when the run covers one tower only. */
  towerId?: string;
  towerName?: string;
  state: ProjectRunState;
  startedAt?: string | null;
  finishedAt?: string | null;
  floorsTotal: number;
  /** Floors this job analyses (the rest had no photos). Progress is measured against this. */
  floorsQueued?: number;
  floorsSkippedNoPhotos?: number;
  floorsDone: number;
  floorsFailed: number;
  current?: { floorId: string; floorName: string; startedAt?: string | null } | null;
  errors?: { floorId: string; message: string }[];
}

/** A project run as listed for the app-wide indicator. */
export interface BackgroundProjectRun extends ProjectRunStatus {
  jobId: string;
  projectId: string;
  projectName?: string;
  createdAt?: string | null;
}

export interface ProjectAnalyzeStart {
  jobId: string;
  floorsTotal: number;
  floorsQueued: number;
  floorsSkippedNoPhotos: number;
}

export type ProjectFloorStatus =
  | 'completed' | 'in_progress' | 'not_started' | 'no_photos' | 'not_analysed';

export interface ProjectOverviewTotals {
  floors: number;
  analysed: number;
  completed: number;
  inProgress: number;
  notStarted: number;
  noPhotos: number;
  awaitingEvidence?: number;
  /** Floors with photos but no analysis yet. */
  notAnalysed?: number;
  progressPct: number;
  estimatePct?: number | null;
  coveragePct?: number;
  roomsTotal?: number;
  roomsPhotographed?: number;
  activitiesAssessed?: number;
  needsReview?: number;
}

export interface ProjectTowerRow {
  towerId: string;
  towerName: string;
  floors: number;
  progressPct: number;
  completed: number;
  inProgress: number;
  notStarted: number;
  noPhotos: number;
}

export interface ProjectFloorRow {
  floorId: string;
  floorName: string;
  towerId: string;
  towerName: string;
  status: ProjectFloorStatus;
  progressPct: number | null;
  estimatePct?: number | null;
  coveragePct?: number | null;
  flatsTotal?: number;
  flatsCompleted?: number;
  roomsTotal?: number;
  roomsPhotographed?: number;
  capturesCount?: number;
  lastAnalysedAt?: string | null;
  lastInspection?: string | null;
  scopeSize?: number;
  needsReview?: boolean;
}

export interface ProjectActivityRow {
  activityId: string;
  name: string;
  progressPct: number | null;
  coveragePct?: number;
  floorsObserved: number;
}

export interface ProjectOverview {
  projectId: string;
  projectName: string;
  generatedAt?: string;
  lastRun: ProjectRunStatus | null;
  totals: ProjectOverviewTotals;
  towers: ProjectTowerRow[];
  floors: ProjectFloorRow[];
  activities: ProjectActivityRow[];
  timeline: { date: string; progressPct: number }[];
}

async function unwrap<T>(promise: Promise<{ data: ApiResponse<T> }>): Promise<T> {
  const { data } = await promise;
  return data.data as T;
}

export const constructionProgressService = {
  listActivities(): Promise<ActivityDefinition[]> {
    return unwrap(apiClient.get('/construction-progress/activities'));
  },

  listFloors(): Promise<FloorSummary[]> {
    return unwrap(apiClient.get('/construction-progress/floors'));
  },

  getFloorDetail(floorId: string): Promise<FloorProgressSnapshot | null> {
    return unwrap(apiClient.get(`/construction-progress/floors/${floorId}`));
  },

  analyzeFloor(floorId: string, opts: { background?: boolean; source?: AnalysisSource } = {}): Promise<AnalyzeJob> {
    // Starts a background job — the HTTP call returns immediately. Poll
    // getAnalyzeJob / getActiveAnalyzeJob until completed|failed.
    // background=true additionally asks the server to notify when it finishes.
    return unwrap(
      apiClient.post(`/construction-progress/floors/${floorId}/analyze`, undefined, {
        timeout: 60_000,
        params: (opts.background || normalizeAnalysisSource(opts.source) === 'tours')
          ? { ...(opts.background ? { background: true } : {}), ...(analysisSourceParam(opts.source) ?? {}) }
          : undefined,
      }),
    );
  },

  /** Background analyses that are running or finished recently (admins: whole org; managers: their projects). */
  listBackgroundAnalyses(): Promise<BackgroundAnalysisJob[]> {
    return unwrap(apiClient.get('/construction-progress/analyze/background'));
  },

  /** Whole-project runs that are running or finished recently (they always run on the server). */
  listBackgroundProjectAnalyses(): Promise<BackgroundProjectRun[]> {
    return unwrap(apiClient.get('/construction-progress/analyze/background/projects'));
  },

  /** Turn a running (foreground) analysis into a background one: notify me when it is done. */
  continueAnalyzeInBackground(floorId: string, jobId: string): Promise<AnalyzeJob> {
    return unwrap(
      apiClient.put(`/construction-progress/floors/${floorId}/analyze/jobs/${jobId}/background`, {}),
    );
  },

  getAnalyzeJob(floorId: string, jobId: string): Promise<AnalyzeJob> {
    return unwrap(
      apiClient.get(`/construction-progress/floors/${floorId}/analyze/jobs/${jobId}`),
    );
  },

  getActiveAnalyzeJob(floorId: string): Promise<AnalyzeJob | null> {
    return unwrap(
      apiClient.get(`/construction-progress/floors/${floorId}/analyze/active`),
    );
  },

  getFloorScope(floorId: string): Promise<FloorScope> {
    return unwrap(apiClient.get(`/construction-progress/floors/${floorId}/scope`));
  },

  saveFloorScope(floorId: string, activityIds: string[], applyTo: ScopeApplyTo = 'floor'): Promise<FloorScope> {
    return unwrap(apiClient.put(`/construction-progress/floors/${floorId}/scope`, { activityIds, applyTo }));
  },

  /** Whole project, or only one tower's floors when `towerId` is given. */
  analyzeProject(projectId: string, opts: { towerId?: string; floorIds?: string[]; source?: AnalysisSource } = {}): Promise<ProjectAnalyzeStart> {
    const params = { ...(opts.towerId ? { towerId: opts.towerId } : {}), ...(analysisSourceParam(opts.source) ?? {}) };
    // Only the ticked floors are analysed when floorIds is given.
    const body = opts.floorIds ? { floorIds: opts.floorIds } : undefined;
    return unwrap(apiClient.post(`/construction-progress/projects/${projectId}/analyze`, body, {
      timeout: 60_000,
      params: Object.keys(params).length ? params : undefined,
    }));
  },

  /** Stop the running whole-project analysis. Floors already finished keep their results. */
  cancelProjectAnalysis(projectId: string): Promise<ProjectRunStatus> {
    return unwrap(apiClient.post(`/construction-progress/projects/${projectId}/analyze/cancel`));
  },

  /** Stop a running floor analysis. */
  cancelFloorAnalysis(floorId: string, jobId: string): Promise<AnalyzeJob> {
    return unwrap(apiClient.post(`/construction-progress/floors/${floorId}/analyze/jobs/${jobId}/cancel`));
  },

  getProjectAnalyzeStatus(projectId: string, jobId?: string): Promise<ProjectRunStatus | null> {
    const tail = jobId ? `/${jobId}` : '';
    return unwrap(apiClient.get(`/construction-progress/projects/${projectId}/analyze/status${tail}`));
  },

  getProjectOverview(projectId: string): Promise<ProjectOverview> {
    return unwrap(apiClient.get(`/construction-progress/projects/${projectId}/overview`));
  },

  getTimeline(floorId: string): Promise<TimelinePoint[]> {
    return unwrap(apiClient.get(`/construction-progress/floors/${floorId}/timeline`));
  },

  getHeatmap(floorId: string): Promise<RoomHeatmapEntry[]> {
    return unwrap(apiClient.get(`/construction-progress/floors/${floorId}/heatmap`));
  },

  compare(floorId: string, fromSnapshotId: string, toSnapshotId: string): Promise<FloorComparison> {
    return unwrap(
      apiClient.get(`/construction-progress/floors/${floorId}/compare`, {
        params: { from: fromSnapshotId, to: toSnapshotId },
      }),
    );
  },

  deleteFloorReports(floorId: string): Promise<{ deletedCount: number }> {
    return unwrap(apiClient.delete(`/construction-progress/floors/${floorId}`));
  },

  createReview(payload: ProgressReviewCreate): Promise<ProgressReview> {
    return unwrap(apiClient.post('/construction-progress/reviews', payload));
  },

  listReviews(params?: { floorId?: string; snapshotId?: string }): Promise<ProgressReview[]> {
    return unwrap(apiClient.get('/construction-progress/reviews', { params }));
  },

  reviewSummary(params?: { floorId?: string }): Promise<ProgressReviewSummary> {
    return unwrap(apiClient.get('/construction-progress/reviews/summary', { params }));
  },
};

export const ACTIVITY_STATUS_LABELS: Record<ActivityStatus, string> = {
  no_evidence: 'No Photos Yet',
  not_assessed: 'Awaiting Capture',
  not_observable: 'Not Observable',
  in_progress: 'Work in Progress',
  completed: 'Completed',
};
