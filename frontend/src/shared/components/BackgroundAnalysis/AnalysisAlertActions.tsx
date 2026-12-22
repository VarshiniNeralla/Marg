import { Box, Button, IconButton } from '@mui/material';
import { CloseRounded } from '@mui/icons-material';

/**
 * The right-hand side of the "analysis ready" pop-up: the main action (Review / Open floor) when there is one, and always a
 * close button. MUI's Alert only draws its own close "X" when it has no custom action, so with a Review button the pop-up
 * could not be closed except by waiting for it to time out.
 */
export default function AnalysisAlertActions({
  actionLabel, onAction, onClose,
}: { actionLabel: string | null; onAction: () => void; onClose: () => void }) {
  return (
    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
      {actionLabel && (
        <Button color="inherit" size="small" onClick={onAction} sx={{ fontWeight: 700, textTransform: 'none' }}>
          {actionLabel}
        </Button>
      )}
      <IconButton color="inherit" size="small" aria-label="Close" data-testid="analysis-alert-close" onClick={onClose}>
        <CloseRounded sx={{ fontSize: 18 }} />
      </IconButton>
    </Box>
  );
}
