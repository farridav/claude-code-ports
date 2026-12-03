import { atom, read, update } from 'claude-code'
import type { EngineInterface, ProcessRunInit, Register } from 'claude-code'

import type { Listener } from '../types'
import { isSelf, listListeners, listWindowsListeners, plural, stopListener, summary } from './ports'

const PANE = 'ports'
const TITLE = 'Ports'

// Bump the shape tag when Listener changes: it declines what an older version stored.
const listenersAtom = atom({ plugin: 'ports', key: 'listeners' } as const, [], { shape: 'listeners-2' })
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
    String(options.hideProcesses ?? '')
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
      if (confirming === listener.id)
        return (
          <Box columnGap="sm">
            <Button variant="secondary" key={`cancel:${listener.id}`} label="Cancel" onPress={() => void update($, confirmingAtom, () => null)} />
            <Button variant="primary" key={`confirm:${listener.id}`} label="Confirm" onPress={() => void stop(listener)} />
          </Box>
        )
      return (
        <Button
          variant="secondary"
          key={`kill:${listener.id}`}
          label={terminated.has(listener.id) ? 'Force kill' : 'Kill'}
          onPress={() => void update($, confirmingAtom, () => listener.id)}
        />
      )
    }

    const row = (listener: Listener) => (
      <Box flexDirection="column" marginTop={1}>
        <Box justifyContent="space-between" alignItems="center" columnGap="sm">
          <Text wrap="truncate">
            {listener.ports.map(port => (
              <Link href={`http://localhost:${port}`}>{`:${port} `}</Link>
            ))}
            <Text bold>{listener.name}</Text>
            {listener.project && <Text color="suggestion">{` · ${listener.project}`}</Text>}
            {listener.isWindows && <Text dimColor> (win)</Text>}
          </Text>
          {actions(listener)}
        </Box>
        <Text dimColor wrap="truncate">
          {`${listener.pid}  ${listener.command}`}
        </Text>
      </Box>
    )

    return (
      <Box flexDirection="column">
        <Box justifyContent="space-between" alignItems="center" columnGap="sm">
          {checkedAt ? (
            <Text wrap="truncate">
              <Text bold>{plural(listeners.length, 'listening process')}</Text>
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
        {checkedAt && listeners.length === 0 && <Text dimColor>Nothing of yours is listening.</Text>}
        {listeners.map(row)}
      </Box>
    )
  })
}
