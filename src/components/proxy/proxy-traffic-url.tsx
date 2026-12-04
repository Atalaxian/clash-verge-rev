import { TextField } from '@mui/material'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useTrafficUrl } from '@/hooks/use-traffic-url'
import { showNotice } from '@/services/notice-service'
import { isValidUrl } from '@/utils/network'

/// The app-wide throughput reference. Text typed here stays local until it leaves the
/// field, so an unfinished address never reaches a probe, and an empty one restores the
/// default the probes would otherwise use.
export const ProxyTrafficUrlField = () => {
  const { t } = useTranslation()
  const [savedUrl, setTrafficUrl] = useTrafficUrl()
  const [draft, setDraft] = useState<string | null>(null)

  return (
    <TextField
      autoComplete="new-password"
      autoFocus
      hiddenLabel
      autoSave="off"
      size="small"
      variant="outlined"
      value={draft ?? savedUrl}
      placeholder={t('proxies.page.placeholders.trafficCheckUrl')}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft === null) return

        if (!draft.trim() || isValidUrl(draft)) setTrafficUrl(draft)
        else showNotice.warning('proxies.feedback.warnings.invalidTestUrl')
        setDraft(null)
      }}
      sx={{ flex: '1 1 auto', input: { py: 0.65, px: 1 } }}
    />
  )
}
