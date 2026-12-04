import { Box, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import { useCheckProgress } from '@/hooks/use-check-progress'

/// Counts of the check in flight, floating over the window so the numbers stay readable
/// while nodes settle.
export const ProxyCheckStatus = () => {
  const { t } = useTranslation()
  const progress = useCheckProgress()
  if (!progress) return null

  const lines: string[] = []

  // A speed-only run has no pings to count, so it shows the probe line alone.
  if (progress.total > 0) {
    lines.push(
      t('proxies.page.check.delayProgress', {
        group: progress.group,
        done: progress.done,
        total: progress.total,
        left: progress.total - progress.done,
        alive: progress.alive,
        timeout: progress.timeout,
        error: progress.error,
      }),
    )
  }

  if (progress.trafficTotal > 0) {
    lines.push(
      t('proxies.page.check.trafficProgress', {
        group: progress.group,
        done: progress.trafficDone,
        total: progress.trafficTotal,
        left: progress.trafficTotal - progress.trafficDone,
        alive: progress.trafficAlive,
        shaped: progress.trafficShaped,
        blocked: progress.trafficBlocked,
      }),
    )
  }

  return (
    <Box
      sx={{
        position: 'fixed',
        bottom: 24,
        left: '50%',
        transform: 'translateX(-50%)',
        // Above the list, below a dialog, so a confirmation stays readable mid-check.
        zIndex: (theme) => theme.zIndex.modal - 1,
        maxWidth: 'min(80vw, 640px)',
        px: 1.75,
        py: 1,
        display: 'flex',
        flexDirection: 'column',
        gap: 0.25,
        borderRadius: 8,
        bgcolor: (theme) =>
          theme.palette.mode === 'dark' ? '#1e1f27' : '#ffffff',
        border: '1px solid #000000',
        boxShadow: 6,
      }}
    >
      {lines.map((line) => (
        <Typography
          key={line}
          sx={{
            fontSize: 14,
            lineHeight: 1.45,
            fontWeight: 500,
            color: (theme) =>
              theme.palette.mode === 'dark' ? '#ffffff' : '#000000',
          }}
        >
          {line}
        </Typography>
      ))}
    </Box>
  )
}
