import { Box, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { colors } from '@theme/tokens';
import { ANALYSIS_SOURCE_LABEL, normalizeAnalysisSource, type AnalysisSource } from '@/utils/analysisSource';

const HELP: Record<AnalysisSource, string> = {
  captures: 'Every photo taken at the capture points, as shown in the Capture Gallery. This is the default.',
  tours: 'Only the 360 panoramas that are stops in a published virtual tour.',
};

/** "Which images should the analysis use?" Capture Gallery (default) or the published Virtual Tours. */
export default function AnalysisSourcePicker({
  value, onChange, disabled,
}: {
  value: AnalysisSource;
  onChange: (next: AnalysisSource) => void;
  disabled?: boolean;
}) {
  return (
    <Box data-testid="analysis-source-picker" sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: '0.6875rem', fontWeight: 700, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: '0.04em', mb: 0.5 }}>
        Analyse from
      </Typography>
      <ToggleButtonGroup
        exclusive
        size="small"
        value={value}
        disabled={disabled}
        onChange={(_e, next) => { if (next) onChange(normalizeAnalysisSource(next)); }}
        aria-label="Images to analyse"
        sx={{ flexWrap: 'wrap', '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 600, fontSize: '0.8125rem', px: 1.5 } }}
      >
        <ToggleButton value="captures">{ANALYSIS_SOURCE_LABEL.captures}</ToggleButton>
        <ToggleButton value="tours">{ANALYSIS_SOURCE_LABEL.tours}</ToggleButton>
      </ToggleButtonGroup>
      <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, mt: 0.5 }}>{HELP[value]}</Typography>
    </Box>
  );
}
