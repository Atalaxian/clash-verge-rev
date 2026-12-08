import AccessTimeRounded from '@mui/icons-material/AccessTimeRounded'
import BalanceRounded from '@mui/icons-material/BalanceRounded'
import CompareArrowsRounded from '@mui/icons-material/CompareArrowsRounded'
import DownloadForOfflineRounded from '@mui/icons-material/DownloadForOfflineRounded'
import DownloadRounded from '@mui/icons-material/DownloadRounded'
import MyLocationRounded from '@mui/icons-material/MyLocationRounded'
import PlayArrowRounded from '@mui/icons-material/PlayArrowRounded'
import SearchOffRounded from '@mui/icons-material/SearchOffRounded'
import SearchRounded from '@mui/icons-material/SearchRounded'
import SortByAlphaRounded from '@mui/icons-material/SortByAlphaRounded'
import SortRounded from '@mui/icons-material/SortRounded'
import SpeedRounded from '@mui/icons-material/SpeedRounded'
import StopRounded from '@mui/icons-material/StopRounded'
import TimerRounded from '@mui/icons-material/TimerRounded'
import TrendingUpRounded from '@mui/icons-material/TrendingUpRounded'
import VisibilityOffRounded from '@mui/icons-material/VisibilityOffRounded'
import VisibilityRounded from '@mui/icons-material/VisibilityRounded'
import WifiTetheringOffRounded from '@mui/icons-material/WifiTetheringOffRounded'
import WifiTetheringRounded from '@mui/icons-material/WifiTetheringRounded'
import { Box, IconButton, type SxProps, TextField } from '@mui/material'
import { useDebounceFn } from 'ahooks'
import { memo, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { useCheckMode } from '@/hooks/use-check-mode'
import { useCheckProgress } from '@/hooks/use-check-progress'
import { useVerge } from '@/hooks/use-verge'
import checkProgress from '@/services/check-progress'
import delayManager from '@/services/delay'
import { showNotice } from '@/services/notice-service'
import { isValidUrl } from '@/utils/network'

import { BaseSearchBox, type SearchState } from '../base'

import { ProxyTrafficUrlField } from './proxy-traffic-url'
import { effectiveSortType, nextSortType } from './use-filter-sort'
import type { HeadState } from './use-head-state'

interface Props {
  sx?: SxProps
  side?: 'left' | 'right'
  url?: string
  groupName: string
  headState: HeadState
  onLocation: (groupName: string) => void
  onCheck: (groupName: string) => void
  onHeadState: (groupName: string, val: Partial<HeadState>) => void
}

export const ProxyGroupTools = memo(function ProxyGroupTools(props: Props) {
  const {
    sx,
    side = 'right',
    url,
    groupName,
    headState,
    onCheck,
    onHeadState,
    onLocation,
  } = props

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

  const { verge } = useVerge()
  const defaultLatencyUrl =
    verge?.default_latency_test?.trim() ||
    'http://cp.cloudflare.com/generate_204'

  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    delayManager.setUrl(groupName, testUrl?.trim() || url || defaultLatencyUrl)
  }, [groupName, testUrl, defaultLatencyUrl, url])

  // 过滤输入是高频操作，且每次都会触发整组代理的重新过滤/排序与虚拟列表重渲染，
  // 因此对写入 headState 的动作做防抖，避免每输入一个字符就过滤一次。
  const { run: applyFilter, flush: flushFilter } = useDebounceFn(
    (state: SearchState) => {
      onHeadState(groupName, {
        filterText: state.text,
        filterMatchCase: state.matchCase,
        filterMatchWholeWord: state.matchWholeWord,
        filterUseRegularExpression: state.useRegularExpression,
      })
    },
    { wait: 600 },
  )

  // 关闭过滤框或卸载时立即应用最后一次输入，避免丢失未生效的过滤条件。
  useEffect(() => {
    if (textState !== 'filter') flushFilter()
  }, [textState, flushFilter])
  useEffect(() => () => flushFilter(), [flushFilter])

  const textInput = (
    <>
      {textState === 'filter' && (
        <Box sx={{ flex: '1 1 auto' }}>
          <BaseSearchBox
            inputRef={inputRef}
            defaultValue={filterText}
            matchCase={filterMatchCase}
            matchWholeWord={filterMatchWholeWord}
            useRegularExpression={filterUseRegularExpression}
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
            }}
            onSearch={(_, state) => applyFilter(state)}
          />
        </Box>
      )}

      {withDelay && textState === 'url' && !checking && (
        <TextField
          inputRef={inputRef}
          autoComplete="new-password"
          hiddenLabel
          autoSave="off"
          value={testUrl}
          size="small"
          variant="outlined"
          placeholder={t('proxies.page.placeholders.delayCheckUrl')}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          onChange={(e) => onHeadState(groupName, { testUrl: e.target.value })}
          sx={{ flex: '1 1 auto', input: { py: 0.65, px: 1 } }}
        />
      )}

      {withSpeed && trafficUrlEditing && !checking && <ProxyTrafficUrlField />}
    </>
  )

  return (
    <Box
      sx={{
        display: 'flex',
        justifyContent: side === 'left' ? 'start' : 'end',
        alignItems: 'center',
        gap: 0.5,
        height: 36,
        flex: 1,
        ml: side === 'left' ? 0 : 2,
        ...sx,
      }}
    >
      {side === 'right' && textInput}
      <IconButton
        size="small"
        color="inherit"
        title={t('proxies.page.tooltips.locate')}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          if (!headState.open)
            // eslint-disable-next-line @eslint-react/dom-no-flush-sync
            flushSync(() => onHeadState(groupName, { open: true }))
          onLocation(groupName)
        }}
      >
        <MyLocationRounded fontSize="inherit" />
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
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          nextCheckMode()
        }}
      >
        {checkMode === 'delay' && <TimerRounded fontSize="inherit" />}
        {checkMode === 'speed' && <SpeedRounded fontSize="inherit" />}
        {checkMode === 'delay-speed' && (
          <CompareArrowsRounded fontSize="inherit" />
        )}
      </IconButton>

      <IconButton
        size="small"
        color={checking ? 'error' : 'inherit'}
        title={
          checking
            ? t('proxies.page.tooltips.checkStop')
            : t('proxies.page.tooltips.checkStart')
        }
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          // Only one batch runs app-wide, so while one is running this button stops it.
          if (checking) {
            checkProgress.cancel()
            return
          }
          if (!headState.open)
            // eslint-disable-next-line @eslint-react/dom-no-flush-sync
            flushSync(() => onHeadState(groupName, { open: true }))
          if (withDelay && testUrl?.trim() && !isValidUrl(testUrl)) {
            showNotice.warning('proxies.feedback.warnings.invalidTestUrl')
            return
          }
          onCheck(groupName)
        }}
      >
        {checking ? (
          <StopRounded fontSize="inherit" />
        ) : (
          <PlayArrowRounded fontSize="inherit" />
        )}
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
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          if (!headState.open)
            // eslint-disable-next-line @eslint-react/dom-no-flush-sync
            flushSync(() => onHeadState(groupName, { open: true }))
          onHeadState(groupName, {
            sortType: nextSortType(checkMode, sortType),
          })
        }}
      >
        {sort !== 1 && sort !== 2 && sort !== 3 && sort !== 4 && (
          <SortRounded fontSize="inherit" />
        )}
        {sort === 1 && <AccessTimeRounded fontSize="inherit" />}
        {sort === 2 && <SortByAlphaRounded fontSize="inherit" />}
        {sort === 3 && <TrendingUpRounded fontSize="inherit" />}
        {sort === 4 && <BalanceRounded fontSize="inherit" />}
      </IconButton>

      {/* A batch reads the address once, so neither the button nor the field moves mid-run. */}
      {withDelay && (
        <IconButton
          size="small"
          disabled={checking}
          color="inherit"
          title={t('proxies.page.tooltips.delayCheckUrl')}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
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
            setTimeout(() => inputRef.current?.focus())
          }}
        >
          {textState === 'url' ? (
            <WifiTetheringOffRounded fontSize="inherit" />
          ) : (
            <WifiTetheringRounded fontSize="inherit" />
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
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            if (!trafficUrlEditing) {
              // The head must be open for the field to have room beside these buttons.
              if (!headState.open)
                // eslint-disable-next-line @eslint-react/dom-no-flush-sync
                flushSync(() => onHeadState(groupName, { open: true }))
              if (textState !== null)
                onHeadState(groupName, { textState: null })
            }
            setTrafficUrlEditing(!trafficUrlEditing)
          }}
        >
          {trafficUrlEditing ? (
            <DownloadForOfflineRounded fontSize="inherit" />
          ) : (
            <DownloadRounded fontSize="inherit" />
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
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          if (!headState.open)
            // eslint-disable-next-line @eslint-react/dom-no-flush-sync
            flushSync(() => onHeadState(groupName, { open: true }))
          onHeadState(groupName, { showType: !showType })
        }}
      >
        {showType ? (
          <VisibilityRounded fontSize="inherit" />
        ) : (
          <VisibilityOffRounded fontSize="inherit" />
        )}
      </IconButton>

      <IconButton
        size="small"
        color="inherit"
        title={t('proxies.page.tooltips.filter')}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          if (!headState.open && textState !== 'filter')
            // eslint-disable-next-line @eslint-react/dom-no-flush-sync
            flushSync(() => onHeadState(groupName, { open: true }))
          if (textState !== 'filter') setTrafficUrlEditing(false)
          onHeadState(groupName, {
            textState: textState === 'filter' ? null : 'filter',
          })
          setTimeout(() => inputRef.current?.focus())
        }}
      >
        {textState === 'filter' ? (
          <SearchOffRounded fontSize="inherit" />
        ) : (
          <SearchRounded fontSize="inherit" />
        )}
      </IconButton>
      {side === 'left' && textInput}
    </Box>
  )
})
