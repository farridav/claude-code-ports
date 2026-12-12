import type { EngineInterface, UiPressArgument } from 'claude-code'

type Elements = ReturnType<EngineInterface['ui']['resolve']>
type Children = Parameters<Elements['Box']>[0]['children']

/** Outlines on a 24 by 24 grid, from Tabler Icons (MIT). */
const ICONS = {
  check: 'M5 12l5 5l10 -10',
  refresh: 'M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4',
  stop: 'M7 6a7.75 7.75 0 1 0 10 0M12 4v8',
  x: 'M18 6l-12 12M6 6l12 12',
}

export type Action = {
  key: string
  icon: keyof typeof ICONS
  /** What it does, in full: the tooltip, and what a screen reader says. */
  label: string
  /** The word drawn where there are no icons. */
  word: string
  hotkey?: string
  isDanger?: boolean
  onPress: (e: UiPressArgument) => void
}

/** An Svg is drawn as an image, out of the theme's reach, so it carries a colour for each mode itself. */
function iconSource(icon: Action['icon'], isDanger = false): string {
  const [light, dark] = isDanger ? ['#b3261e', '#f2867f'] : ['#5c5c5c', '#b5b5b5']
  const style = `path{stroke:${light}}@media(prefers-color-scheme:dark){path{stroke:${dark}}}`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><style>${style}</style><path d="${ICONS[icon]}"/></svg>`
}

/** The pieces every pane is drawn from: a header, tinted blocks, and actions that are icons on the desktop and words elsewhere. */
export function pieces(elements: Elements, surface: string) {
  const { Box, Button, Text } = elements
  const Svg = surface === 'desktop' && 'Svg' in elements ? elements.Svg : null

  const action = ({ key, icon, label, word, hotkey, isDanger, onPress }: Action) => {
    if (!Svg) {
      const color = isDanger ? 'error' : undefined
      return (
        <Button plain key={key} label={word} hotkey={hotkey} dimColor={!isDanger} onPress={onPress}>
          <Text color={color}>{word}</Text>
        </Button>
      )
    }
    return (
      <Box key={`tip:${key}`} position="relative">
        <Button plain key={key} label={label} hotkey={hotkey} onPress={onPress}>
          <Svg source={iconSource(icon, isDanger)} alt={label} width={16} height={16} />
        </Button>
        {/* Reaches left from the button's right edge, as the pane cuts off what passes its own. */}
        <Box position="absolute" top={2} right={0} paddingX="sm" backgroundColor="text" display="none" hover={{ display: 'flex' }}>
          <Text size="caption" color="inverseText" wrap="truncate">
            {label}
          </Text>
        </Box>
      </Box>
    )
  }

  const actions = (all: Action[]) => (
    <Box columnGap={Svg ? 'xs' : 'sm'} alignItems="center" flexShrink={0}>
      {all.map(action)}
    </Box>
  )

  const isTerminal = surface === 'terminal'

  const header = (title: string, detail: Children, all: Action[]) => (
    <Box justifyContent="space-between" alignItems="center" columnGap="sm">
      {isTerminal ? (
        <Text wrap="truncate">
          <Text bold>{title}</Text>
          {detail && <Text dimColor> · {detail}</Text>}
        </Text>
      ) : (
        <Box flexDirection="column" flexShrink={1}>
          <Text bold size="heading" wrap="truncate">
            {title}
          </Text>
          {detail && (
            <Text dimColor size="caption" wrap="truncate">
              {detail}
            </Text>
          )}
        </Box>
      )}
      {actions(all)}
    </Box>
  )

  // The one terminal theme colour that stands apart from the pane's own background in light and dark alike.
  // Elsewhere a see-through grey does.
  const tint = isTerminal ? 'userMessageBackgroundHover' : '#80808020'
  const block = (label: string | null, children: Children) => (
    <Box
      flexDirection="column"
      marginTop="md"
      paddingX={isTerminal ? 1 : 'md'}
      paddingY="sm"
      rowGap="sm"
      backgroundColor={tint}
      {...(isTerminal ? {} : { borderStyle: 'round', borderColor: tint })}
    >
      {label !== null && (
        <Text dimColor size="caption" wrap="truncate">
          {label}
        </Text>
      )}
      {children}
    </Box>
  )

  return { actions, block, header }
}
