import { atom, read, update } from 'claude-code'
import type { EngineInterface, ProcessRunInit, Register } from 'claude-code'

import type { Listener } from '../types'
import { CLAUDE_CODE, isSelf, listListeners, listWindowsListeners, plural, shortCommand, stopListener, summary } from './ports'

const PANE = 'ports'
const TITLE = 'Ports'
/** Windows tools that listen all day and run as admin, so stopping them fails anyway. Matches plugin.json's default. */
const HIDDEN_BY_DEFAULT = 'vmms, usbipd, tailscaled'

// Bump the shape tag when Listener changes: it declines what an older version stored.
const listenersAtom = atom({ plugin: 'ports', key: 'listeners' } as const, [], { shape: 'listeners-3' })
const errorAtom = atom({ plugin: 'ports', key: 'error' } as const, null)
const confirmingAtom = atom({ plugin: 'ports', key: 'confirming' } as const, null)
const terminatedAtom = atom({ plugin: 'ports', key: 'terminated' } as const, [])
const checkedAtom = atom({ plugin: 'ports', key: 'checkedAt' } as const, null)

// Module variables start over on a reload; session.start runs again then.
let refreshing: Promise<void> | null = null
/** The engine's own pid: its row gets no Kill, so the pane can't end the session it lives in. */
let selfPid = 0
/** Under WSL the Windows side is listed too. */
let isWsl = false
/** Names from the `hideProcesses` setting, lower-cased. */
let hidden = new Set<string>()
/** Hidden by its whole name or its first word, so `next` hides `next dev`. */
const isHidden = (name: string) => [name, name.split(' ')[0] ?? ''].some(word => hidden.has(word.toLowerCase()))
/** Project groups first, then Windows, then Other. */
const rank = (heading: string) => ['Windows', 'Other'].indexOf(heading) + 1

/** Lists the ports into state, or the reason it couldn't into `error`; never rejects. One at a time: a second ask joins the first. */
function refresh($: EngineInterface): Promise<void> {
  return (refreshing ??= (async () => {
    try {
      const run = (argv: readonly string[], init?: ProcessRunInit) => $.process.run(argv, init)
      // One side failing (no lsof, Windows interop off) still lists the other.
      const [linux, windows] = await Promise.allSettled([listListeners(run), isWsl ? listWindowsListeners(run) : []])
      const listeners = [linux, windows]
        .flatMap(side => (side.status === 'fulfilled' ? side.value : []))
        .filter(one => !isHidden(one.name))
        .sort((a, b) => (a.ports[0] ?? 0) - (b.ports[0] ?? 0))
      const failures = { Linux: linux, Windows: windows }
      const error =
        Object.entries(failures)
          .flatMap(([side, result]) => (result.status === 'rejected' ? [`${side}: ${String(result.reason)}`] : []))
          .join('; ') || null
      // The timer lists every few seconds: write only what changed, so an idle pane isn't redrawn.
      if (JSON.stringify(listeners) !== JSON.stringify(await read($, listenersAtom))) await update($, listenersAtom, () => listeners)
      if ((await read($, errorAtom)) !== error) await update($, errorAtom, () => error)
      // Forget listeners that have gone, so a reused pid isn't offered a force kill.
      const ids = new Set(listeners.map(one => one.id))
      if ((await read($, terminatedAtom)).some(id => !ids.has(id))) await update($, terminatedAtom, all => all.filter(id => ids.has(id)))
    } catch (error) {
      await update($, errorAtom, () => String(error))
    }
    const now = await $.clock.now()
    await update($, checkedAtom, () => now)
  })().finally(() => {
    refreshing = null
  }))
}

export const register: Register = (on, options) => {
  // Never more often than every 5 seconds: each listing runs lsof twice and ps once, and netstat and PowerShell under WSL.
  const refreshMs = Math.max(5, Number(options.refreshSeconds ?? 15)) * 1000
  hidden = new Set(
    String(options.hideProcesses ?? HIDDEN_BY_DEFAULT)
      .split(',')
      .map(name => name.trim().toLowerCase())
      .filter(Boolean),
  )

  on('session.start', async ($, e, next) => {
    // $PPID of a command the engine runs is the engine itself. CLAUDE_PID won't do: it is inherited, so a session
    // started from another names its parent. netstat.exe on the PATH means WSL with Windows interop on.
    const probe = await $.process.run(['sh', '-c', 'echo $PPID; command -v netstat.exe']).catch(() => null)
    const [ppid = '', netstat = ''] = probe?.stdout.split('\n') ?? []
    selfPid = Number(ppid) || 0
    isWsl = netstat.endsWith('netstat.exe')
    await $.command.register({ name: 'ports', description: 'Show the servers listening on local ports in a pane' })
    void $.ui.open({ id: PANE, title: TITLE })
    void refresh($)
    $.clock.every(refreshMs, () => void refresh($))
    return next(e)
  })

  on('command.run', { command: 'ports' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    await refresh($)
    const error = await read($, errorAtom)
    // Names, ports and pids only: command lines can carry secrets, so they stay in the pane.
    const listeners = await read($, listenersAtom)
    const lines = [`${plural(listeners.length, 'process')} listening:`, ...listeners.map(one => summary(one, selfPid))]
    return { text: [...lines, ...(error ? [`Couldn't list them all: ${error}`] : [])].join('\n') }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Link, Text } = $.ui.resolve(e)
    const [listeners, error, confirming, terminatedIds, checkedAt] = await Promise.all([
      read($, listenersAtom),
      read($, errorAtom),
      read($, confirmingAtom),
      read($, terminatedAtom),
      read($, checkedAtom),
    ])
    const terminated = new Set(terminatedIds)

    const stop = async (listener: Listener) => {
      await update($, confirmingAtom, () => null)
      // Windows is always forced; see stopListener.
      const isForced = listener.isWindows || terminated.has(listener.id)
      const failure = await stopListener((argv, init) => $.process.run(argv, init), listener, isForced)
      if (failure) $.ui.toast(`Couldn't stop it: ${failure}`)
      else {
        $.ui.toast(`${isForced ? 'Killed' : 'Stopping'} ${listener.name}`)
        if (!isForced) await update($, terminatedAtom, all => [...all, listener.id])
      }
      // A moment for it to let go of its ports before listing again.
      await $.clock.sleep(500)
      await refresh($)
    }

    const actions = (listener: Listener) => {
      if (isSelf(listener, selfPid)) return <Text dimColor>this session</Text>
      if (listener.isAdmin) return <Text dimColor>admin</Text>
      if (confirming === listener.id)
        return (
          <Box columnGap="sm">
            <Button plain dimColor key={`cancel:${listener.id}`} label="Cancel" onPress={() => void update($, confirmingAtom, () => null)} />
            <Button
              plain
              key={`confirm:${listener.id}`}
              label={terminated.has(listener.id) ? 'Force stop?' : 'Stop?'}
              onPress={() => void stop(listener)}
            />
          </Box>
        )
      return <Button plain dimColor key={`stop:${listener.id}`} label="■" onPress={() => void update($, confirmingAtom, () => listener.id)} />
    }

    // Ports as chips, coloured by side: this machine's, or Windows' seen from WSL. The pid and command line show on hover.
    const row = (listener: Listener) => (
      <Box key={`row:${listener.id}`} flexDirection="column">
        <Box justifyContent="space-between" alignItems="center" columnGap="sm">
          <Text wrap="truncate">
            {listener.ports.map((port, at) => (
              <Text>
                {at > 0 && ' '}
                <Link href={`http://localhost:${port}`}>
                  <Text backgroundColor={listener.isWindows ? 'merged' : 'suggestion'} color="inverseText">{` ${port} `}</Text>
                </Link>
              </Text>
            ))}
            <Text bold>{`  ${listener.name}`}</Text>
            {listener.isWindows && listener.project && <Text dimColor> (win)</Text>}
          </Text>
          {actions(listener)}
        </Box>
        <Box display="none" hover={{ display: 'flex' }}>
          <Text dimColor wrap="truncate">{`pid ${listener.pid} · ${shortCommand(listener.command)}`}</Text>
        </Box>
      </Box>
    )

    // Grouped by project; the rest by side. Claude Code sessions fold into one entry with no stop: each is an open chat.
    const sessions = listeners.filter(one => one.name === CLAUDE_CODE)
    const others = listeners.filter(one => one.name !== CLAUDE_CODE)
    const groups = new Map<string, Listener[]>()
    for (const one of others) {
      const heading = one.project ?? (one.isWindows ? 'Windows' : 'Other')
      groups.set(heading, [...(groups.get(heading) ?? []), one])
    }
    const headings = [...groups.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    const sessionProjects = [...new Set(sessions.flatMap(one => one.project ?? []))]

    return (
      <Box flexDirection="column">
        <Box justifyContent="space-between" alignItems="center" columnGap="sm">
          {checkedAt ? (
            <Text wrap="truncate">
              <Text bold>{plural(others.length, 'listening process')}</Text>
              <Text dimColor>{` · ${new Date(checkedAt).toTimeString().slice(0, 8)}`}</Text>
            </Text>
          ) : (
            <Text color="warning">Listing ports…</Text>
          )}
          <Button variant="secondary" key="refresh" hotkey="r" label="Refresh" onPress={() => void refresh($)} />
        </Box>
        {error && (
          <Text color="error" wrap="truncate">
            {`⚠ ${error}`}
          </Text>
        )}
        {checkedAt && others.length === 0 && <Text dimColor>Nothing of yours is listening.</Text>}
        {headings.map(heading => (
          <Box flexDirection="column" marginTop="lg" rowGap="sm">
            <Text bold color={rank(heading) === 0 ? 'suggestion' : undefined} dimColor={rank(heading) > 0}>
              {heading}
            </Text>
            {(groups.get(heading) ?? []).map(row)}
          </Box>
        ))}
        {sessions.length > 0 && (
          <Box flexDirection="column" marginTop="lg">
            <Text wrap="truncate">
              <Text bold dimColor>
                Claude Code
              </Text>
              <Text dimColor>{` · ${plural(sessions.length, 'session')}`}</Text>
            </Text>
            <Text dimColor wrap="truncate">
              {sessionProjects.join(', ')}
            </Text>
          </Box>
        )}
      </Box>
    )
  })
}
