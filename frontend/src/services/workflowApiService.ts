import apiClient from './apiClient';
import type { ApiResponse, PaginatedResponse } from '@/types/dto';
import type { WorkflowDataState } from '@store/workflowStore';
import { removeTombstones } from '@store/tombstones';
import type {
  MockAuditLog,
  MockCapture,
  MockDefect,
  MockFloorPlan,
  MockNotification,
  MockProject,
  MockTour,
  MockTower,
} from '@/data/mockData';
import type { WfCapturePin, WfFlat, WfFloor, WfRoom } from '@store/workflowStore';
import type { CapturedFloorRow } from '@/utils/capturedFloors';

type Snapshot = Omit<WorkflowDataState, 'uidCounter' | 'users'>;

/** Stored under two spellings with the same value; a project load sends the first (TWIN_FIELDS in workspace_snapshot.py). */
const TWIN_FIELDS = [
  ['mediaAssets', 'media_assets'], ['thumbnailUrl', 'thumbnail_url'], ['previewUrl', 'preview_url'],
  ['processedPanoramaUrl', 'processed_panorama_url'], ['originalUrl', 'original_url'],
  ['originalFileUrl', 'original_file_url'], ['fileUrl', 'file_url'], ['rawPdfUrl', 'raw_pdf_url'],
  ['panoramaUrls', 'panorama_urls'],
] as const;

export function restoreTwins(record: object): void {
  const r = record as Record<string, unknown>;
  for (const [a, b] of TWIN_FIELDS) if (a in r && !(b in r)) r[b] = r[a];
  if (Array.isArray(r.mediaAssets)) for (const asset of r.mediaAssets) if (asset && typeof asset === 'object') restoreTwins(asset);
}

/** Ready-made totals, so the overview never needs the records behind them. */
export interface WorkspaceStats {
  projects: Record<string, {
    captures: number; capturesLast7Days: number; inReview: number; processed: number;
    /** Cards in the Capture Gallery: one per point (its latest photo), plus photos on no point. */
    galleryCards: number; rooms: number; pins: number;
  }>;
  capturedFloors: CapturedFloorRow[];
  /** Highest number used in any id of the organization; new ids are numbered above it. */
  maxIdSuffix: number;
}

async function getData<T>(request: Promise<{ data: ApiResponse<T> }>): Promise<T> {
  const { data } = await request;
  return data.data as T;
}

export interface RecoveredPhoto {
  id: string;
  filename?: string | null;
  cameraTimeLocal?: string | null;
  uploadedAt?: string | null;
  status?: string;
  captureId?: string | null;
  originalUrl?: string | null;
  panoramaUrl?: string | null;
  thumbnailUrl?: string | null;
}

export interface RecoveredList {
  items: RecoveredPhoto[];
  /** Photos in this list (the visible ones, or the ones whose image file is gone). */
  total: number;
  /** Photos whose image file is missing from storage: kept, but not shown by default. */
  hiddenTotal?: number;
  /** Photos not checked for a file yet. */
  uncheckedTotal?: number;
}

export interface RecoveredFileCheck {
  checked: number;
  ok: number;
  missing: number;
  remaining: number;
}

export interface RecoveredImportResult {
  found?: number;
  imported?: number;
  dryRun?: boolean;
}

export const workflowApiService = {
  async listRecoveredPhotos(skip = 0, limit = 60, files: 'ok' | 'missing' = 'ok'): Promise<RecoveredList> {
    return getData(apiClient.get('/recovered-photos', { params: { status: 'unassigned', files, skip, limit } }));
  },

  /** Marks which photos have their image file (one batch per call; repeat until remaining is 0). */
  async checkRecoveredFiles(recheck = false): Promise<RecoveredFileCheck> {
    return getData(apiClient.post('/recovered-photos/check-files', null, { params: recheck ? { recheck: true } : undefined }));
  },

  async importRecoveredPhotos(apply: boolean): Promise<RecoveredImportResult> {
    return getData(apiClient.post('/recovered-photos/import', null, { params: { apply } }));
  },

  async assignRecoveredPhoto(photoId: string, pinId: string): Promise<{ captureId?: string }> {
    return getData(apiClient.post(`/recovered-photos/${encodeURIComponent(photoId)}/assign`, { pinId }));
  },

  async dismissRecoveredPhoto(photoId: string): Promise<void> {
    await apiClient.post(`/recovered-photos/${encodeURIComponent(photoId)}/dismiss`);
  },

  /** The complete workspace. `projectIds` leaves out the points and plans of other projects (field engineers). */
  async snapshot(projectIds?: string[]): Promise<Partial<WorkflowDataState>> {
    const params = projectIds?.length ? { project_ids: projectIds.join(',') } : undefined;
    return getData<Snapshot>(apiClient.get('/workflow/snapshot', { params }));
  },

  /** Projects, towers, floors, walkthrough titles and totals. An older server answers with everything and no `stats`. */
  async snapshotCore(): Promise<Partial<WorkflowDataState> & { stats?: WorkspaceStats }> {
    const params = { scope: 'core', tz_offset: -new Date().getTimezoneOffset() };
    return getData(apiClient.get('/workflow/snapshot', { params }));
  },

  /** Rooms, captures, points, plans and complete walkthroughs of one project. */
  async snapshotProject(projectId: string): Promise<Partial<WorkflowDataState>> {
    const data = await getData<Snapshot>(apiClient.get('/workflow/snapshot', { params: { scope: 'project', project_id: projectId } }));
    for (const list of [data.captures, data.tours, data.floorPlans]) for (const r of list ?? []) restoreTwins(r);
    return data;
  },

  /** The few capture, point and plan fields the Analytics page counts, for every project. */
  async snapshotAnalytics(): Promise<Pick<WorkflowDataState, 'captures' | 'floorPlans' | 'capturePins'>> {
    return getData(apiClient.get('/workflow/snapshot', { params: { scope: 'analytics' } }));
  },

  async createProject(project: MockProject): Promise<MockProject> {
    return getData<MockProject>(apiClient.post('/projects', project));
  },

  async updateProject(id: string, patch: Partial<MockProject>): Promise<MockProject> {
    return getData<MockProject>(apiClient.put(`/projects/${id}`, patch));
  },

  async deleteProject(id: string): Promise<void> {
    await apiClient.delete(`/projects/${id}`);
  },

  async listProjects(): Promise<PaginatedResponse<MockProject>> {
    return getData<PaginatedResponse<MockProject>>(apiClient.get('/projects'));
  },

  async createTower(tower: MockTower): Promise<MockTower> {
    return getData<MockTower>(apiClient.post(`/projects/${tower.projectId}/towers`, tower));
  },

  async updateTower(id: string, patch: Partial<MockTower>): Promise<MockTower> {
    return getData<MockTower>(apiClient.put(`/towers/${id}`, patch));
  },

  async deleteTower(id: string): Promise<void> {
    await apiClient.delete(`/towers/${id}`);
  },

  async createFloor(floor: WfFloor): Promise<WfFloor> {
    return getData<WfFloor>(apiClient.post(`/towers/${floor.towerId}/floors`, floor));
  },

  async updateFloor(id: string, patch: Partial<WfFloor>): Promise<WfFloor> {
    return getData<WfFloor>(apiClient.put(`/floors/${id}`, patch));
  },

  async deleteFloor(id: string): Promise<void> {
    await apiClient.delete(`/floors/${id}`);
  },

  async createFlat(flat: WfFlat): Promise<WfFlat> {
    return getData<WfFlat>(apiClient.post(`/floors/${flat.floorId}/flats`, flat));
  },

  async updateFlat(id: string, patch: Partial<WfFlat>): Promise<WfFlat> {
    return getData<WfFlat>(apiClient.put(`/flats/${id}`, patch));
  },

  async deleteFlat(id: string): Promise<void> {
    await apiClient.delete(`/flats/${id}`);
  },

  async createRoom(room: WfRoom): Promise<WfRoom> {
    return getData<WfRoom>(apiClient.post(`/flats/${room.flatId}/rooms`, room));
  },

  async updateRoom(id: string, patch: Partial<WfRoom>): Promise<WfRoom> {
    return getData<WfRoom>(apiClient.put(`/rooms/${id}`, patch));
  },

  async deleteRoom(id: string): Promise<void> {
    await apiClient.delete(`/rooms/${id}`);
  },

  async createCapture(capture: MockCapture): Promise<MockCapture> {
    return getData<MockCapture>(apiClient.post('/captures', capture));
  },

  async updateCaptureReview(id: string, patch: Partial<MockCapture>): Promise<MockCapture> {
    return getData<MockCapture>(apiClient.put(`/captures/${id}/review`, patch));
  },

  async updateCapturePublish(id: string, patch: Partial<MockCapture>): Promise<MockCapture> {
    return getData<MockCapture>(apiClient.put(`/captures/${id}/publish`, patch));
  },

  async deleteCapture(id: string): Promise<void> {
    await apiClient.delete(`/captures/${id}`);
  },

  async createTour(tour: MockTour): Promise<MockTour> {
    return getData<MockTour>(apiClient.post('/tours', tour));
  },

  async updateTour(id: string, patch: Partial<MockTour>): Promise<MockTour> {
    return getData<MockTour>(apiClient.put(`/tours/${id}/status`, patch));
  },

  async deleteTour(id: string): Promise<void> {
    await apiClient.delete(`/tours/${id}`);
  },

  async createFloorPlan(floorPlan: MockFloorPlan): Promise<MockFloorPlan> {
    return getData<MockFloorPlan>(apiClient.post('/floor-plans', floorPlan));
  },

  async deleteFloorPlan(id: string): Promise<void> {
    await apiClient.delete(`/floor-plans/${id}`);
  },

  // ── Capture Pins ──
  async createCapturePin(pin: WfCapturePin): Promise<WfCapturePin> {
    // serverSeen is a client-only bookkeeping flag (see pinSync.ts): never store it on the server.
    const { serverSeen: _clientOnly, ...body } = pin;
    return getData<WfCapturePin>(apiClient.post(`/floor-plans/${pin.floorPlanId}/pins`, body));
  },

  async updateCapturePin(id: string, patch: Partial<WfCapturePin>): Promise<WfCapturePin> {
    return getData<WfCapturePin>(apiClient.put(`/pins/${id}`, patch));
  },

  async deleteCapturePin(id: string): Promise<void> {
    await apiClient.delete(`/pins/${id}`);
  },

  /** Delete many points of one floor in one request. Points the server kept (they have photos) come back on the next load. */
  async deleteCapturePins(floorPlanId: string, pinIds: string[], includeCaptured: boolean): Promise<void> {
    const res = await getData<{ keptPinIds?: string[] }>(
      apiClient.post(`/floor-plans/${floorPlanId}/pins/delete-many`, { pinIds, includeCaptured }),
    );
    if (res?.keptPinIds?.length) removeTombstones(...res.keptPinIds);
  },

  async createPredefinedPin(
    floorPlanId: string,
    payload: { x: number; y: number; flatName: string; roomName: string; label?: string },
  ): Promise<WfCapturePin> {
    return getData<WfCapturePin>(
      apiClient.post(`/floor-plans/${floorPlanId}/predefined-pins`, payload),
    );
  },

  async updatePredefinedPin(
    floorPlanId: string,
    pinId: string,
    patch: Partial<WfCapturePin>,
  ): Promise<WfCapturePin> {
    return getData<WfCapturePin>(
      apiClient.patch(`/floor-plans/${floorPlanId}/predefined-pins/${pinId}`, patch),
    );
  },

  async deletePredefinedPin(floorPlanId: string, pinId: string, force = false): Promise<void> {
    await apiClient.delete(`/floor-plans/${floorPlanId}/predefined-pins/${pinId}`, {
      params: { force },
    });
  },

  async setPinsVisibility(floorPlanId: string, visible: boolean): Promise<MockFloorPlan> {
    return getData<MockFloorPlan>(
      apiClient.patch(`/floor-plans/${floorPlanId}/pins-visibility`, { visible }),
    );
  },

  async copyPinsFromFloor(targetFloorId: string, sourceFloorId: string, opts?: {
    targetFloorPlanId?: string;
    sourceFloorPlanId?: string;
  }): Promise<{
    copiedCount: number;
    pins: WfCapturePin[];
    targetFloorPlanId: string;
    sourceFloorPlanId: string;
  }> {
    return getData(apiClient.post(`/floors/${targetFloorId}/pins/copy-from`, {
      sourceFloorId,
      targetFloorPlanId: opts?.targetFloorPlanId,
      sourceFloorPlanId: opts?.sourceFloorPlanId,
    }));
  },

  /** Copy every floor plan and labelled capture point of one tower into another tower of the same project. */
  async removeTowerFloorPlans(towerId: string, floorPlanIds: string[], includeCaptured: boolean): Promise<{
    removedPlanIds: string[]; keptPlanIds: string[]; removedPinIds: string[];
  }> {
    return getData(apiClient.post(`/towers/${towerId}/remove-floor-plans`, { floorPlanIds, includeCaptured }, { timeout: 180_000 }));
  },

  async importTowerLayout(targetTowerId: string, sourceTowerId: string, floorNumbers?: number[]): Promise<{
    floors: WfFloor[];
    floorPlans: MockFloorPlan[];
    pins: WfCapturePin[];
    imported: { floor: string; pins: number; note?: string }[];
    skipped: { floor: string; reason: string }[];
    floorsCreated: number;
  }> {
    return getData(apiClient.post(`/towers/${targetTowerId}/import-from/${sourceTowerId}`, floorNumbers ? { floorNumbers } : {}, { timeout: 60_000 }));
  },

  /** Copy one floor's labelled points onto other floors (only those with a plan and no points yet). */
  async bulkCopyPins(body: { sourceFloorId: string; sourceFloorPlanId?: string; targetFloorIds: string[]; replaceExisting?: boolean }): Promise<{
    pins: WfCapturePin[];
    copied: { floorId: string; floor: string; floorPlanId: string; pins: number; replaced?: number; keptWithPhotos?: number }[];
    skipped: { floorId: string; floor: string; reason: string }[];
  }> {
    return getData(apiClient.post('/floor-pins/bulk-copy', body, { timeout: 60_000 }));
  },

  async createDefect(defect: MockDefect): Promise<MockDefect> {
    return getData<MockDefect>(apiClient.post('/defects', defect));
  },

  async updateDefect(id: string, patch: Partial<MockDefect>): Promise<MockDefect> {
    return getData<MockDefect>(apiClient.put(`/defects/${id}`, patch));
  },

  async markNotificationRead(id: string): Promise<MockNotification> {
    return getData<MockNotification>(apiClient.put(`/notifications/${id}/read`, {}));
  },

  async markAllNotificationsRead(): Promise<void> {
    await apiClient.put('/notifications/read-all', {});
  },

  async deleteNotification(id: string): Promise<void> {
    await apiClient.delete(`/notifications/${id}`);
  },

  async createNotification(notification: MockNotification): Promise<MockNotification> {
    return getData<MockNotification>(apiClient.post('/notifications', notification));
  },

  async createAuditLog(auditLog: MockAuditLog): Promise<MockAuditLog> {
    return getData<MockAuditLog>(apiClient.post('/audit-logs', auditLog));
  },
};
