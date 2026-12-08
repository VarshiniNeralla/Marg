/** Which photos a progress analysis looks at. */
export type AnalysisSource = 'captures' | 'tours';

/** Nothing chosen means the Capture Gallery images. */
export const DEFAULT_ANALYSIS_SOURCE: AnalysisSource = 'captures';

export function normalizeAnalysisSource(value: unknown): AnalysisSource {
  return value === 'tours' ? 'tours' : DEFAULT_ANALYSIS_SOURCE;
}

export const ANALYSIS_SOURCE_LABEL: Record<AnalysisSource, string> = {
  captures: 'Capture Gallery images',
  tours: 'Virtual tours',
};

/** Query parameter for the API: the default is never sent, so old servers and old calls behave as before. */
export function analysisSourceParam(value: unknown): { source: 'tours' } | undefined {
  return normalizeAnalysisSource(value) === 'tours' ? { source: 'tours' } : undefined;
}
