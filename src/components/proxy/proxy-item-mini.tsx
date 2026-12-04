import { CheckCircleOutlineRounded } from '@mui/icons-material'
import { alpha, Box, ListItemButton, styled, Typography } from '@mui/material'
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
  onClick?: (member: ResolvedProxyMember) => void
}

// 多列布局
export const ProxyItemMini = (props: Props) => {
  const { group, member, selected, showType = true, onClick } = props
  const details = memberDetails(member)
  const unresolved = member.kind === 'unresolved'
  const name = member.ref.name
  const type = unresolved ? member.ref.reason : (details?.type ?? '')
  const now = member.kind === 'group' ? member.group.now : undefined

  const { t } = useTranslation()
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
    <ListItemButton
      dense
      disabled={unresolved}
      selected={!unresolved && selected}
      onClick={unresolved ? undefined : () => onClick?.(member)}
      sx={[
        {
          minHeight: 56,
          borderRadius: 1.5,
          pl: 1.5,
          pr: 1,
          justifyContent: 'space-between',
          alignItems: 'center',
        },
        ({ palette: { mode, primary } }) => {
          const bgcolor = mode === 'light' ? '#ffffff' : '#24252f'
          const selectColor = mode === 'light' ? primary.main : primary.light

          return {
            '& .the-pin, & .the-unpin': {
              position: 'absolute',
              fontSize: '12px',
              top: '-5px',
              right: '-5px',
            },
            '& .the-unpin': { filter: 'grayscale(1)' },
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
          }
        },
      ]}
    >
      <Box title={`${name}\n${now ?? ''}`} sx={{ overflow: 'hidden' }}>
        <Typography
          variant="body2"
          component="div"
          color="text.primary"
          sx={{
            display: 'block',
            textOverflow: 'ellipsis',
            wordBreak: 'break-all',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
          }}
        >
          {name}
        </Typography>

        {showType && (
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'nowrap',
              flex: 'none',
              marginTop: '4px',
            }}
          >
            {now && (
              <Typography
                variant="body2"
                component="div"
                color="text.secondary"
                sx={{
                  display: 'block',
                  textOverflow: 'ellipsis',
                  wordBreak: 'break-all',
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                  marginRight: '8px',
                }}
              >
                {now}
              </Typography>
            )}
            <TypeBox color="text.secondary" component="span">
              {type}
            </TypeBox>
            {!unresolved && details?.udp && (
              <TypeBox color="text.secondary" component="span">
                UDP
              </TypeBox>
            )}
            {!unresolved && details?.xudp && (
              <TypeBox color="text.secondary" component="span">
                XUDP
              </TypeBox>
            )}
            {!unresolved && details?.tfo && (
              <TypeBox color="text.secondary" component="span">
                TFO
              </TypeBox>
            )}
            {!unresolved && details?.mptcp && (
              <TypeBox color="text.secondary" component="span">
                MPTCP
              </TypeBox>
            )}
            {!unresolved && details?.smux && (
              <TypeBox color="text.secondary" component="span">
                SMUX
              </TypeBox>
            )}
          </Box>
        )}
      </Box>
      <Box
        sx={{
          ml: 0.5,
          display: isPreset ? 'none' : 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          gap: 0.25,
          color: 'primary.main',
        }}
      >
        {/* Delay and speed stack in the card's right column, in mode order, so the pair
            reads top-to-bottom before the selection mark. */}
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
          type !== 'Direct' &&
          delayValue !== -2 &&
          delayValue < 0 &&
          selected && (
            // 展示已选择的 icon
            <CheckCircleOutlineRounded
              sx={{ fontSize: 16, mr: 0.5, display: 'block' }}
            />
          )}
      </Box>
      {!unresolved && group.fixed && group.fixed === name && (
        // 展示 fixed 状态
        <span
          className={name === group.now ? 'the-pin' : 'the-unpin'}
          title={
            group.type === 'URLTest'
              ? t('proxies.page.labels.delayCheckReset')
              : ''
          }
        >
          📌
        </span>
      )}
    </ListItemButton>
  )
}

const TypeBox = styled(Box, {
  shouldForwardProp: (prop) => prop !== 'component',
})<{ component?: React.ElementType }>(({ theme: { typography } }) => ({
  display: 'inline-block',
  border: '1px solid #ccc',
  borderColor: 'text.secondary',
  color: 'text.secondary',
  borderRadius: 4,
  fontSize: 10,
  fontFamily: typography.fontFamily,
  marginRight: '4px',
  marginTop: 'auto',
  padding: '0 4px',
  lineHeight: 1.5,
}))
