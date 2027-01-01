import { useCallback, useEffect, useState } from 'react';
import { workflowApiService } from '@/services/workflowApiService';
import { useWorkflowStore, type WorkflowDataState } from '@store/workflowStore';
import { useWorkspaceLoadStore } from '@store/workspaceLoad';

type Records = Pick<WorkflowDataState, 'captures' | 'floorPlans' | 'capturePins'>;
const NOTHING: Records = { captures: [], floorPlans: [], capturePins: [] };

/** The captures, plans and points Analytics counts: a light list of every project, not the complete records. */
export function useAnalyticsRecords() {
  const mode = useWorkspaceLoadStore(s => s.mode);
  const storeCaptures = useWorkflowStore(s => s.captures);
  const storePlans = useWorkflowStore(s => s.floorPlans);
  const storePins = useWorkflowStore(s => s.capturePins);
  const [light, setLight] = useState<Records | null>(null);
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);

  useEffect(() => {
    if (mode !== 'onDemand') return;
    let live = true;
    setLight(null);
    setError('');
    workflowApiService.snapshotAnalytics()
      .then(r => { if (live) setLight(r); })
      .catch(e => { if (live) setError(e instanceof Error && e.message ? e.message : 'Could not load the figures'); });
    return () => { live = false; };
  }, [mode, again]);

  const reload = useCallback(() => setAgain(n => n + 1), []);
  const from: Records = mode === 'onDemand'
    ? light ?? NOTHING
    : { captures: storeCaptures, floorPlans: storePlans, capturePins: storePins };
  return {
    captures: from.captures, floorPlans: from.floorPlans, pins: from.capturePins,
    loading: mode === 'onDemand' && !light && !error, error, reload,
  };
}
