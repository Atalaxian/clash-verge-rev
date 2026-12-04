import { Box, keyframes, styled } from '@mui/material'

/// Fields that start measuring at the same moment share one animation phase, so a batch that
/// lights several fields at once pulses them in lockstep instead of at random offsets. Fields
/// that start later still differ by their own mount-anchored phase.
const SHARED_DOTS_PHASE = Math.random()

interface Props {
  /// Measured text the field shows until it is hovered; empty before the first run.
  value: string
  /// Which measurement a press here starts, shown in place of the value on hover.
  checkLabel: string
  /// The node is being measured: the field shows dots instead of a value.
  checking?: boolean
  /// A run owns the list, so this field is not a trigger right now.
  runActive?: boolean
  color?: string
  title?: string
  onCheck: () => void
}

const dot = keyframes`
  0%, 80%, 100% { opacity: 0.2; transform: scale(0.75); }
  40% { opacity: 1; transform: scale(1); }
`

// A measurement doubles as the trigger for re-measuring that node, so the swap is scoped to
// the field instead of a row-wide hover. The three states are stacked in one grid cell and
// the box keeps a fixed size, so hovering a short label over a long rate moves nothing.
const FieldBox = styled(Box)(({ theme }) => ({
  cursor: 'pointer',
  display: 'grid',
  placeItems: 'center',
  boxSizing: 'border-box',
  minWidth: 64,
  height: 24,
  padding: '0 6px',
  fontSize: 14,
  lineHeight: 1,
  borderRadius: '4px',
  whiteSpace: 'nowrap',
  transition: 'background-color 120ms ease',
  '& .the-value, & .the-dots, & .the-check': { gridArea: '1 / 1' },
  '& .the-check': {
    visibility: 'hidden',
    color: theme.palette.primary.main,
  },
  // One step darker than the surface so the hovered field reads as the trigger.
  '&:hover': { backgroundColor: theme.palette.action.selected },
  // The trigger shows wherever a press would start a fresh measurement: any field outside a
  // run that is not measuring itself.
  '&.is-checkable:hover .the-value, &.is-checkable:hover .the-dots': {
    visibility: 'hidden',
  },
  '&.is-checkable:hover .the-check': { visibility: 'visible' },
  // While a run owns the list no field is a trigger, and a queued one shows nothing at all.
  '&.is-blocked': { cursor: 'default', pointerEvents: 'none' },
}))

const Dots = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 2,
  '& i': {
    width: 5,
    height: 5,
    borderRadius: '50%',
    // Fixed ink on the row surface rather than the field's own colour, which is empty or
    // red while a measurement is in flight; dark theme needs the light ink to stay visible.
    backgroundColor: theme.palette.mode === 'dark' ? '#ffffff' : '#000000',
    animation: `${dot} 0.9s infinite linear`,
  },
}))

export const CheckField = ({
  value,
  checkLabel,
  checking = false,
  runActive = false,
  color,
  title,
  onCheck,
}: Props) => {
  // Outside a group run any settled field is a trigger, so hovering it always names the
  // measurement a press would start. A field already measuring keeps its dots.
  const checkable = !checking && !runActive

  return (
    <FieldBox
      title={title}
      className={[
        runActive ? 'is-blocked' : '',
        checkable ? 'is-checkable' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={(event) => {
        // The row selects the node on click; a field press only runs the check.
        event.preventDefault()
        event.stopPropagation()
        if (!checking && !runActive) onCheck()
      }}
      sx={{ color }}
    >
      <span className="the-value">{value || '\u00a0'}</span>
      <span
        className="the-dots"
        style={{ visibility: checking ? 'visible' : 'hidden' }}
      >
        <Dots aria-hidden>
          {['first', 'second', 'third'].map((key, index) => (
            <i
              key={key}
              style={{
                animationDelay: `${-(SHARED_DOTS_PHASE + index * 0.15)}s`,
              }}
            />
          ))}
        </Dots>
      </span>
      <span className="the-check">{checkLabel}</span>
    </FieldBox>
  )
}
