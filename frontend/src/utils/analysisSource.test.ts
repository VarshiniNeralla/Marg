import { describe, expect, it } from 'vitest';
import { analysisSourceParam, DEFAULT_ANALYSIS_SOURCE, normalizeAnalysisSource } from './analysisSource';

describe('analysis source', () => {
  it('defaults to the capture gallery when nothing is chosen', () => {
    expect(DEFAULT_ANALYSIS_SOURCE).toBe('captures');
    expect(normalizeAnalysisSource(undefined)).toBe('captures');
    expect(normalizeAnalysisSource(null)).toBe('captures');
    expect(normalizeAnalysisSource('anything else')).toBe('captures');
    expect(normalizeAnalysisSource('tours')).toBe('tours');
  });

  it('only sends a parameter for the tour choice', () => {
    expect(analysisSourceParam('captures')).toBeUndefined();
    expect(analysisSourceParam(undefined)).toBeUndefined();
    expect(analysisSourceParam('tours')).toEqual({ source: 'tours' });
  });
});
