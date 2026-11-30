import apiClient from './apiClient';
import type { ApiResponse } from '@/types/dto';
import type { Annotation } from '@/utils/annotationGeometry';

export interface ReviewNote {
  id: string;
  tourId: string;
  captureId: string;
  text: string;
  annotation: Annotation | null;
  resolved: boolean;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface NewReviewNote {
  captureId: string;
  text: string;
  annotation?: Annotation | null;
}

export type RemarkStatus = 'all' | 'open' | 'resolved';

/** A review note with where it was written, for the Reviews tab. */
export interface ReviewRemark extends ReviewNote {
  shapeCount: number;
  capturedAt?: string | null;
  tour: { id: string; roomName: string; towerName: string; projectName: string; floorLabel: string };
}

export interface ReviewRemarkPage {
  items: ReviewRemark[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  counts: Record<RemarkStatus, number>;
}

export const reviewNoteService = {
  /** Every remark this person may read (admins: all; engineers: those on their own tours). Read-only. */
  async listRemarks(params: { status: RemarkStatus; page: number; pageSize: number }): Promise<ReviewRemarkPage> {
    const { data } = await apiClient.get<ApiResponse<ReviewRemarkPage>>('/review-notes', { params });
    return data.data as ReviewRemarkPage;
  },

  async list(tourId: string): Promise<ReviewNote[]> {
    const { data } = await apiClient.get<ApiResponse<ReviewNote[]>>(`/tours/${tourId}/review-notes`);
    return data.data ?? [];
  },

  async create(tourId: string, payload: NewReviewNote): Promise<ReviewNote> {
    const { data } = await apiClient.post<ApiResponse<ReviewNote>>(`/tours/${tourId}/review-notes`, payload);
    return data.data!;
  },

  async update(noteId: string, payload: { text?: string; resolved?: boolean; removeAnnotation?: boolean }): Promise<ReviewNote> {
    const { data } = await apiClient.put<ApiResponse<ReviewNote>>(`/review-notes/${noteId}`, payload);
    return data.data!;
  },

  async remove(noteId: string): Promise<void> {
    await apiClient.delete(`/review-notes/${noteId}`);
  },
};
