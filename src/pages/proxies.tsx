import { LanOutlined, LanRounded, WarningRounded } from '@mui/icons-material'
import { Box, Button, ButtonGroup, Typography } from '@mui/material'
import { useLockFn } from 'ahooks'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BaseConfig } from 'tauri-plugin-mihomo-api'

import { BaseDialog, BasePage, TooltipIcon } from '@/components/base'
import { ProviderButton } from '@/components/proxy/provider-button'
import {
  parseChainConfigItems,
  type ProxyChainItem,
} from '@/components/proxy/proxy-chain-model'
import { ProxyCheckStatus } from '@/components/proxy/proxy-check-status'
import { ProxyGroups } from '@/components/proxy/proxy-groups'
import { useIsCheckRunning } from '@/hooks/use-check-progress'
import { useClashMode, useRuntimeConfig } from '@/hooks/use-clash'
import {
  useAppRefreshers,
  useClashConfigData,
} from '@/providers/app-data-context'
import {
  getRuntimeProxyChainConfig,
  patchClashMode,
  updateProxyChainConfigInRuntime,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import { setCacheData } from '@/services/query-client'
import { debugLog } from '@/utils/debug'

const MODES = ['rule', 'global', 'direct'] as const
type Mode = (typeof MODES)[number]
const MODE_SET = new Set<string>(MODES)
const asMode = (value: unknown): Mode | undefined => {
  const normalized = value?.toString().toLowerCase()
  return normalized && MODE_SET.has(normalized)
    ? (normalized as Mode)
    : undefined
}

const ProxyPage = () => {
  const { t } = useTranslation()

  // 从 localStorage 恢复链式代理按钮状态
  const [isChainMode, setIsChainMode] = useState(() => {
    try {
      const saved = localStorage.getItem('proxy-chain-mode-enabled')
      return saved === 'true'
    } catch {
      return false
    }
  })
  const [chainConfirmOpen, setChainConfirmOpen] = useState(false)

  const [chainConfigItems, setChainConfigItems] = useState<
    ProxyChainItem[] | null
  >(null)

  const { clashConfig } = useClashConfigData()
  const { refreshClashConfig } = useAppRefreshers()

  const controllerMode = asMode(clashConfig?.mode)
  // The controller answers with the live mode; the saved config and the runtime file answer
  // when it has nothing to say. Reading only the controller made a page that mounts without
  // it fall back to the default tab and overwrite the mode the user chose.
  const needModeFallback = controllerMode === undefined
  const { data: savedMode } = useClashMode(needModeFallback)
  const { data: runtimeConfig } = useRuntimeConfig(needModeFallback)
  const curMode =
    controllerMode ?? asMode(savedMode) ?? asMode(runtimeConfig?.mode)
  const runActive = useIsCheckRunning()
  // A speed probe routes through global mode while it streams its sample, and that
  // temporary mode reaches this page through the config refreshes. Keep the tab and the
  // list on the mode the user chose for the whole run.
  const modeBeforeRunRef = useRef<Mode | null>(null)
  if (!runActive) modeBeforeRunRef.current = curMode ?? 'rule'
  // A page mounting mid-run has no earlier mode to hold, so it shows what the config says.
  const shownMode =
    runActive && modeBeforeRunRef.current
      ? modeBeforeRunRef.current
      : (curMode ?? 'rule')
  const chainWarning = t('proxies.page.chain.warning')

  const onChangeMode = useLockFn(async (mode: Mode) => {
    try {
      // patchClashMode 在后端 PATCH 失败时会 reject，需提示用户而非静默失败
      await mutate(() => patchClashMode(mode), {
        id: 'patch-clash-mode',
        errorNotice: false,
      })
      // Write through the live cache so the tab never flashes the previous mode while the
      // reads catch up.
      await setCacheData<BaseConfig>(['getClashConfig'], (old) =>
        old ? { ...old, mode } : old,
      )
      await refreshClashConfig()
    } catch (error) {
      showNotice.error(error)
    }
  })

  const applyChainMode = (enabled: boolean) => {
    setIsChainMode(enabled)
    if (!enabled) setChainConfigItems(null)
    localStorage.setItem('proxy-chain-mode-enabled', enabled.toString())
  }

  const onExitChainMode = useLockFn(async () => {
    // 退出链式代理模式时，清除链式代理配置
    try {
      debugLog('Exiting chain mode, clearing chain configuration')
      const result = await mutate(() => updateProxyChainConfigInRuntime(null), {
        id: 'update-proxy-chain-runtime',
        errorNotice: false,
      })
      if (!result.ok) return
      debugLog('Chain configuration cleared successfully')
    } catch (error) {
      console.error('Failed to clear chain configuration:', error)
      showNotice.error(error)
      return
    }
    applyChainMode(false)
  })

  const onToggleChainMode = () => {
    if (isChainMode) onExitChainMode().catch(() => {})
    else setChainConfirmOpen(true)
  }

  // 当开启链式代理模式时，获取配置数据
  useEffect(() => {
    if (!isChainMode) return

    let cancelled = false

    const fetchChainConfig = async () => {
      try {
        const exitNode = localStorage.getItem('proxy-chain-exit-node')

        if (!exitNode) {
          console.error('No proxy chain exit node found in localStorage')
          if (!cancelled) {
            setChainConfigItems([])
          }
          return
        }

        const configData = await getRuntimeProxyChainConfig(exitNode)
        if (!cancelled) {
          setChainConfigItems(
            configData ? parseChainConfigItems(configData) : [],
          )
        }
      } catch (error) {
        console.error('Failed to get runtime proxy chain config:', error)
        if (!cancelled) {
          setChainConfigItems([])
        }
      }
    }

    fetchChainConfig().catch(() => {})

    return () => {
      cancelled = true
    }
  }, [isChainMode])

  useEffect(() => {
    // Only a mode the core actually reports as unusable gets coerced; a missing read is
    // answered by the saved mode below, not rewritten.
    if (clashConfig?.mode && !asMode(clashConfig.mode)) {
      onChangeMode('rule').catch(() => {})
    }
  }, [clashConfig?.mode, onChangeMode])

  return (
    <BasePage
      full
      contentStyle={{ height: '100%' }}
      title={
        isChainMode ? (
          <Box
            component="span"
            data-tauri-drag-region="true"
            sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}
          >
            {t('proxies.page.title.chainMode')}
            <TooltipIcon
              title={chainWarning}
              icon={WarningRounded}
              color="warning"
              sx={{ p: 0.25 }}
            />
          </Box>
        ) : (
          t('proxies.page.title.default')
        )
      }
      header={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ProviderButton />

          {/* A run owns the routing and the list built from it, so switching the mode
              mid-run would rebuild the rows and desync the checks in flight. */}
          <ButtonGroup size="small" disabled={runActive}>
            {MODES.map((mode) => (
              <Button
                key={mode}
                variant={mode === shownMode ? 'contained' : 'outlined'}
                onClick={() => onChangeMode(mode)}
                sx={{ textTransform: 'capitalize' }}
              >
                {t(`proxies.page.modes.${mode}`)}
              </Button>
            ))}
          </ButtonGroup>

          <Button
            size="small"
            variant={isChainMode ? 'contained' : 'outlined'}
            onClick={onToggleChainMode}
            sx={{ ml: 1 }}
            startIcon={
              isChainMode ? (
                <LanRounded fontSize="small" />
              ) : (
                <LanOutlined fontSize="small" />
              )
            }
          >
            {t('proxies.page.actions.toggleChain')}
          </Button>
        </Box>
      }
    >
      <ProxyGroups
        mode={shownMode}
        isChainMode={isChainMode}
        chainConfigItems={chainConfigItems}
        onExitChainMode={onExitChainMode}
      />
      <ProxyCheckStatus />
      <BaseDialog
        open={chainConfirmOpen}
        title={t('proxies.page.actions.toggleChain')}
        okBtn={t('proxies.page.chain.confirmEnable')}
        cancelBtn={t('proxies.page.chain.keepDisabled')}
        contentSx={{ width: { xs: 320, sm: 420 } }}
        onCancel={() => setChainConfirmOpen(false)}
        onClose={() => setChainConfirmOpen(false)}
        onOk={() => {
          setChainConfirmOpen(false)
          applyChainMode(true)
        }}
      >
        <Typography variant="body2">{chainWarning}</Typography>
      </BaseDialog>
    </BasePage>
  )
}

export default ProxyPage
