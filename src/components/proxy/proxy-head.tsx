import {
  AccessTimeRounded,
  BalanceRounded,
  CompareArrowsRounded,
  DownloadForOfflineRounded,
  DownloadRounded,
  MyLocationRounded,
  PlayArrowRounded,
  SearchOffRounded,
  SearchRounded,
  SortByAlphaRounded,
  SortRounded,
  SpeedRounded,
  StopRounded,
  TimerRounded,
  TrendingUpRounded,
  VisibilityRounded,
  VisibilityOffRounded,
  WifiTetheringRounded,
  WifiTetheringOffRounded,
} from '@mui/icons-material'
import { Box, IconButton, TextField, type SxProps } from '@mui/material'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { BaseSearchBox } from '@/components/base'
import { useCheckMode } from '@/hooks/use-check-mode'
import { useCheckProgress } from '@/hooks/use-check-progress'
import { useVerge } from '@/hooks/use-verge'
import checkProgress from '@/services/check-progress'
import delayManager from '@/services/delay'
import { showNotice } from '@/services/notice-service'
import { debugLog } from '@/utils/debug'
import { isValidUrl } from '@/utils/network'

import { ProxyTrafficUrlField } from './proxy-traffic-url'
import { effectiveSortType, nextSortType } from './use-filter-sort'
import type { HeadState } from './use-head-state'

interface Props {
  sx?: SxProps
  url?: string
  groupName: string
  headState: HeadState
  onLocation: (groupName: string) => void
  onCheck: (groupName: string) => void
  onHeadState: (groupName: string, val: Partial<HeadState>) => void
}

const defaultSx: SxProps = {}

export const ProxyHead = ({
  sx = defaultSx,
  url,
  groupName,
  headState,
  onHeadState,
  onLocation,
  onCheck,
}: Props) => {
  const {
    showType,
    sortType,
    filterText,
    textState,
    testUrl,
    filterMatchCase,
    filterMatchWholeWord,
    filterUseRegularExpression,
  } = headState

  const { t } = useTranslation()
  // A run reads the mode once, so it must not change while probes are in flight.
  const progress = useCheckProgress()
  const checking = progress !== null
  const [checkMode, nextCheckMode] = useCheckMode()
  const withDelay = checkMode !== 'speed'
  const withSpeed = checkMode !== 'delay'
  const sort = effectiveSortType(checkMode, sortType)
  const [trafficUrlEditing, setTrafficUrlEditing] = useState(false)
  const [autoFocus, setAutoFocus] = useState(false)

  useEffect(() => {
    // fix the focus conflict
    const timer = setTimeout(() => setAutoFocus(true), 100)
    return () => clearTimeout(timer)
  }, [])

  const { verge } = useVerge()
  const defaultLatencyUrl =
    verge?.default_latency_test?.trim() ||
    'http://cp.cloudflare.com/generate_204'

  useEffect(() => {
    delayManager.setUrl(groupName, testUrl?.trim() || url || defaultLatencyUrl)
  }, [groupName, testUrl, defaultLatencyUrl, url])

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, ...sx }}>
      <IconButton
        size="small"
        color="inherit"
        title={t('proxies.page.tooltips.locate')}
        onClick={() => onLocation(groupName)}
      >
        <MyLocationRounded />
      </IconButton>

      {/* The run takes the mode with it, so the control is locked while probes fly. */}
      <IconButton
        size="small"
        disabled={checking}
        color="inherit"
        title={
          checkMode === 'delay'
            ? t('proxies.page.tooltips.checkModeDelay')
            : checkMode === 'speed'
              ? t('proxies.page.tooltips.checkModeSpeed')
              : t('proxies.page.tooltips.checkModeDelaySpeed')
        }
        onClick={() => nextCheckMode()}
      >
        {checkMode === 'delay' && <TimerRounded />}
        {checkMode === 'speed' && <SpeedRounded />}
        {checkMode === 'delay-speed' && <CompareArrowsRounded />}
      </IconButton>

      <IconButton
        size="small"
        color={checking ? 'error' : 'inherit'}
        title={
          checking
            ? t('proxies.page.tooltips.checkStop')
            : t('proxies.page.tooltips.checkStart')
        }
        onClick={() => {
          debugLog(`[ProxyHead] 点击检查按钮，组: ${groupName}`)
          // Only one batch runs app-wide, so while one is running this button stops it.
          if (checking) {
            checkProgress.cancel()
            return
          }
          if (withDelay && testUrl?.trim() && !isValidUrl(testUrl)) {
            debugLog(`[ProxyHead] 自定义测试URL不合法: ${testUrl}`)
            showNotice.warning('proxies.feedback.warnings.invalidTestUrl')
            return
          }
          // Verdicts live on the node rows, so a run started on a closed head shows them.
          if (!headState.open) onHeadState(groupName, { open: true })
          onCheck(groupName)
        }}
      >
        {checking ? <StopRounded /> : <PlayArrowRounded />}
      </IconButton>

      <IconButton
        size="small"
        color="inherit"
        title={
          [
            t('proxies.page.tooltips.sortDefault'),
            t('proxies.page.tooltips.sortDelay'),
            t('proxies.page.tooltips.sortName'),
            t('proxies.page.tooltips.sortSpeed'),
            t('proxies.page.tooltips.sortCombo'),
          ][sort]
        }
        onClick={() =>
          onHeadState(groupName, {
            sortType: nextSortType(checkMode, sortType),
          })
        }
      >
        {sort !== 1 && sort !== 2 && sort !== 3 && sort !== 4 && (
          <SortRounded />
        )}
        {sort === 1 && <AccessTimeRounded />}
        {sort === 2 && <SortByAlphaRounded />}
        {sort === 3 && <TrendingUpRounded />}
        {sort === 4 && <BalanceRounded />}
      </IconButton>

      {/* A batch reads the address once, so neither the button nor the field moves mid-run. */}
      {withDelay && (
        <IconButton
          size="small"
          disabled={checking}
          color="inherit"
          title={t('proxies.page.tooltips.delayCheckUrl')}
          onClick={() => {
            if (textState === 'url') {
              onHeadState(groupName, { textState: null })
            } else {
              // One text field at a time, so the speed reference field steps aside.
              setTrafficUrlEditing(false)
              // Opening shows the address the check actually uses, not an empty box.
              onHeadState(groupName, {
                textState: 'url',
                testUrl: testUrl?.trim() || url || defaultLatencyUrl,
              })
            }
          }}
        >
          {textState === 'url' ? (
            <WifiTetheringOffRounded />
          ) : (
            <WifiTetheringRounded />
          )}
        </IconButton>
      )}

      {/* A run reads one reference for all its probes, so it stays closed while one runs. */}
      {withSpeed && (
        <IconButton
          size="small"
          disabled={checking}
          color="inherit"
          title={t('proxies.page.tooltips.trafficCheckUrl')}
          onClick={() => {
            if (!trafficUrlEditing && textState !== null) {
              onHeadState(groupName, { textState: null })
            }
            setTrafficUrlEditing(!trafficUrlEditing)
          }}
        >
          {trafficUrlEditing ? (
            <DownloadForOfflineRounded />
          ) : (
            <DownloadRounded />
          )}
        </IconButton>
      )}

      <IconButton
        size="small"
        color="inherit"
        title={
          showType
            ? t('proxies.page.tooltips.showBasic')
            : t('proxies.page.tooltips.showDetail')
        }
        onClick={() => onHeadState(groupName, { showType: !showType })}
      >
        {showType ? <VisibilityRounded /> : <VisibilityOffRounded />}
      </IconButton>

      <IconButton
        size="small"
        color="inherit"
        title={t('proxies.page.tooltips.filter')}
        onClick={() => {
          if (textState !== 'filter') setTrafficUrlEditing(false)
          onHeadState(groupName, {
            textState: textState === 'filter' ? null : 'filter',
          })
        }}
      >
        {textState === 'filter' ? <SearchOffRounded /> : <SearchRounded />}
      </IconButton>

      {textState === 'filter' && (
        <Box sx={{ ml: 0.5, flex: '1 1 auto' }}>
          <BaseSearchBox
            autoFocus={autoFocus}
            value={filterText}
            searchState={{
              matchCase: filterMatchCase,
              matchWholeWord: filterMatchWholeWord,
              useRegularExpression: filterUseRegularExpression,
            }}
            onSearch={(_, state) =>
              onHeadState(groupName, {
                filterText: state.text,
                filterMatchCase: state.matchCase,
                filterMatchWholeWord: state.matchWholeWord,
                filterUseRegularExpression: state.useRegularExpression,
              })
            }
          />
        </Box>
      )}

      {withDelay && textState === 'url' && !checking && (
        <TextField
          autoComplete="new-password"
          autoFocus={autoFocus}
          hiddenLabel
          autoSave="off"
          value={testUrl}
          size="small"
          variant="outlined"
          placeholder={t('proxies.page.placeholders.delayCheckUrl')}
          onChange={(e) => onHeadState(groupName, { testUrl: e.target.value })}
          sx={{ ml: 0.5, flex: '1 1 auto', input: { py: 0.65, px: 1 } }}
        />
      )}

      {/* A run reads one reference for all its probes, so it stays closed while one runs. */}
      {withSpeed && trafficUrlEditing && !checking && <ProxyTrafficUrlField />}
    </Box>
  )
}
