import { Box, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { PhotoLibraryRounded, ThreeSixtyRounded } from '@mui/icons-material';
import { colors } from '@theme/tokens';
import { ANALYSIS_SOURCE_LABEL, normalizeAnalysisSource, type AnalysisSource } from '@/utils/analysisSource';

const HELP: Record<AnalysisSource, string> = {
  captures: 'Every photo taken at the capture points, as shown in the Capture Gallery. This is the default.',
  tours: 'Only the 360 panoramas that are stops in a published virtual tour.',
};

/**
 * "Which images should the analysis use?" Capture Gallery (default) or the published Virtual Tours.
 * A compact segmented control with a one-line explanation under it, so it sits neatly beside an action button.
 */
export default function AnalysisSourcePicker({
  value, onChange, disabled,
}: {
  value: AnalysisSource;
  onChange: (next: AnalysisSource) => void;
  disabled?: boolean;
}) {
  return (
    <Box data-testid="analysis-source-picker" sx={{ minWidth: 0, maxWidth: 420 }}>
      <Typography sx={{ fontSize: '0.6875rem', fontWeight: 700, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: '0.06em', mb: 0.75 }}>
        Analyse from
      </Typography>
      <ToggleButtonGroup
        exclusive
        size="small"
        value={value}
        disabled={disabled}
        onChange={(_e, next) => { if (next) onChange(normalizeAnalysisSource(next)); }}
        aria-label="Images to analyse"
        sx={{
          p: 0.5, gap: 0.5, borderRadius: '12px', backgroundColor: '#eef0f4', flexWrap: 'wrap',
          '& .MuiToggleButtonGroup-grouped': { border: 0, borderRadius: '9px !important', m: 0 },
          '& .MuiToggleButton-root': {
            textTransform: 'none', fontWeight: 600, fontSize: '0.8125rem', px: 1.75, py: 0.625, gap: 0.75,
            color: colors.textMuted, '& svg': { fontSize: 17 },
            '&:hover': { backgroundColor: 'rgba(255,255,255,0.6)' },
            '&.Mui-selected': {
              color: colors.primary, backgroundColor: '#fff', boxShadow: '0 1px 3px rgba(16,24,40,0.14)',
              '&:hover': { backgroundColor: '#fff' },
            },
          },
        }}
      >
        <ToggleButton value="captures"><PhotoLibraryRounded />{ANALYSIS_SOURCE_LABEL.captures}</ToggleButton>
        <ToggleButton value="tours"><ThreeSixtyRounded />{ANALYSIS_SOURCE_LABEL.tours}</ToggleButton>
      </ToggleButtonGroup>
      <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, mt: 0.75, lineHeight: 1.4 }}>{HELP[value]}</Typography>
    </Box>
  );
}
