import { CheckCircleOutlineRounded } from '@mui/icons-material'
import {
  alpha,
  Box,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  styled,
  type SxProps,
  type Theme,
} from '@mui/material'
import { useTranslation } from 'react-i18next'

import { CheckField } from '@/components/proxy/proxy-check-field'
import { useCheckMode } from '@/hooks/use-check-mode'
import { useIsCheckRunning } from '@/hooks/use-check-progress'
import { useProxyDelayState } from '@/hooks/use-proxy-delay-state'
import { useProxyTrafficState } from '@/hooks/use-proxy-traffic-state'
import delayManager from '@/services/delay'
import trafficManager, { trafficTooltip } from '@/services/traffic'
import {
  memberDetails,
  type ProxyGroupView,
  type ResolvedProxyMember,
} from '@/types/proxy-view'

interface Props {
  group: ProxyGroupView
  member: ResolvedProxyMember
  selected: boolean
  showType?: boolean
  sx?: SxProps<Theme>
  onClick?: (member: ResolvedProxyMember) => void
}

const TypeBox = styled('span')(({ theme }) => ({
  display: 'inline-block',
  border: '1px solid #ccc',
  borderColor: alpha(theme.palette.text.secondary, 0.36),
  color: alpha(theme.palette.text.secondary, 0.42),
  borderRadius: 4,
  fontSize: 10,
  marginRight: '4px',
  padding: '0 2px',
  lineHeight: 1.25,
}))

export const ProxyItem = (props: Props) => {
  const { t } = useTranslation()
  const { group, member, selected, showType = true, sx, onClick } = props
  const details = memberDetails(member)
  const unresolved = member.kind === 'unresolved'
  const name = member.ref.name
  const type = unresolved ? member.ref.reason : (details?.type ?? '')
  const now = member.kind === 'group' ? member.group.now : undefined
  const [checkMode] = useCheckMode()
  const withDelay = checkMode !== 'speed'
  const withSpeed = checkMode !== 'delay'
  const runActive = useIsCheckRunning()

  // -1/<=0 为不显示，-2 为 loading
  const { delayValue, isPreset, timeout, checkDelay } = useProxyDelayState(
    member,
    group.name,
  )
  const { trafficState, checkTraffic } = useProxyTrafficState(
    member,
    withSpeed,
    group.name,
  )

  return (
    <ListItem sx={sx}>
      <ListItemButton
        dense
        disabled={unresolved}
        selected={!unresolved && selected}
        onClick={unresolved ? undefined : () => onClick?.(member)}
        sx={[
          { borderRadius: 1 },
          ({ palette: { mode, primary } }) => {
            const bgcolor = mode === 'light' ? '#ffffff' : '#24252f'
            const selectColor = mode === 'light' ? primary.main : primary.light

            return {
              '&.Mui-selected': {
                width: `calc(100% + 3px)`,
                marginLeft: `-3px`,
                borderLeft: `3px solid ${selectColor}`,
                bgcolor:
                  mode === 'light'
                    ? alpha(primary.main, 0.15)
                    : alpha(primary.main, 0.35),
              },
              backgroundColor: bgcolor,
              marginBottom: '8px',
              minHeight: '40px',
            }
          },
        ]}
      >
        <ListItemText
          title={name}
          secondary={
            <>
              <Box
                sx={{
                  display: 'inline-block',
                  marginRight: '8px',
                  fontSize: '14px',
                  color: 'text.primary',
                }}
              >
                {name}
                {showType && now && ` - ${now}`}
              </Box>
              {showType && <TypeBox>{type}</TypeBox>}
              {!unresolved && showType && details?.udp && (
                <TypeBox>UDP</TypeBox>
              )}
              {!unresolved && showType && details?.xudp && (
                <TypeBox>XUDP</TypeBox>
              )}
              {!unresolved && showType && details?.tfo && (
                <TypeBox>TFO</TypeBox>
              )}
              {!unresolved && showType && details?.mptcp && (
                <TypeBox>MPTCP</TypeBox>
              )}
              {!unresolved && showType && details?.smux && (
                <TypeBox>SMUX</TypeBox>
              )}
            </>
          }
        />

        <ListItemIcon
          sx={{
            justifyContent: 'flex-end',
            color: 'primary.main',
            display: isPreset ? 'none' : '',
          }}
        >
          {/* Delay and speed stack in the row's right column, in mode order, so the pair
              reads top-to-bottom before the selection mark. */}
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              gap: 0.25,
            }}
          >
            {/* Both fields exist as soon as their mode does and stay empty until a run
                fills them, so the row is the same height before and after a check. */}
            {!unresolved && withDelay && (
              <CheckField
                value={
                  delayValue >= 0
                    ? delayManager.formatDelay(delayValue, timeout)
                    : ''
                }
                checking={delayValue === -2}
                runActive={runActive}
                checkLabel={t('proxies.page.tooltips.fieldDelay')}
                color={
                  delayValue >= 0
                    ? delayManager.formatDelayColor(delayValue, timeout)
                    : undefined
                }
                onCheck={checkDelay}
              />
            )}

            {!unresolved && withSpeed && (
              // Throughput verdict: whether traffic really reaches through this node.
              <CheckField
                value={
                  trafficState.probe
                    ? trafficManager.formatTraffic(trafficState.probe)
                    : ''
                }
                checking={trafficState.updatedAt > 0 && !trafficState.probe}
                runActive={runActive}
                checkLabel={t('proxies.page.tooltips.fieldSpeed')}
                color={
                  trafficState.probe
                    ? trafficManager.formatTrafficColor(trafficState.probe)
                    : undefined
                }
                title={
                  trafficState.probe
                    ? trafficTooltip(
                        trafficState,
                        (values) =>
                          t('proxies.page.tooltips.trafficFormula', values),
                        t('proxies.page.tooltips.trafficSample'),
                        t('proxies.page.tooltips.trafficDirect'),
                      )
                    : undefined
                }
                onCheck={checkTraffic}
              />
            )}

            {!unresolved &&
              delayValue !== -2 &&
              delayValue <= 0 &&
              selected && (
                // 展示已选择的 icon
                <CheckCircleOutlineRounded sx={{ fontSize: 16 }} />
              )}
          </Box>
        </ListItemIcon>
      </ListItemButton>
    </ListItem>
  )
}
