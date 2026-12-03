import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const ran = (stdout: string) => ({
  value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

/** What lsof and ps say of each process. 300 is the engine itself; 101 is vite, on IPv4 and IPv6 both. */
const HOST: Record<number, { sockets: string[]; command: string; cwd: string }> = {
  101: { sockets: ['127.0.0.1:5173', '[::1]:5173'], command: 'node /home/sam/piano/node_modules/.bin/vite', cwd: '/home/sam/piano' },
  202: {
    sockets: ['*:8000'],
    command: '/home/sam/shop/.venv/bin/python manage.py runserver --settings=prod SECRET_KEY=hush',
    cwd: '/home/sam/shop',
  },
  300: { sockets: ['127.0.0.1:44909'], command: '/home/sam/.claude/remote/ccd-cli/2.1.334-dd2480e155ad --verbose', cwd: '/' },
}

/** What Windows' netstat says, `\r\n` and all: a node server, svchost, System, and an RPC port. */
const NETSTAT = [
  '  Proto  Local Address          Foreign Address        State           PID',
  '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       2308',
  '  TCP    0.0.0.0:445            0.0.0.0:0              LISTENING       4',
  '  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       7001',
  '  TCP    [::]:3000              [::]:0                 LISTENING       7001',
  '  TCP    0.0.0.0:49664          0.0.0.0:0              LISTENING       2036',
  '  TCP    127.0.0.1:3000         127.0.0.1:51000        ESTABLISHED     7001',
].join('\r\n')
const CIM = [
  '2308\tsvchost.exe\t',
  '7001\tnode.exe\t"C:\\Program Files\\nodejs\\node.exe" C:\\code\\blog\\node_modules\\next\\dist\\bin\\next dev',
].join('\r\n')

/** Stands in for the engine and the host's lsof, ps and kill, and Windows' too under WSL. Delete from `alive` to end a process. */
function host(on: On, isWsl = false) {
  const alive = new Set([101, 202, 300, 7001])
  const calls: string[][] = []
  const toasts: string[] = []
  const clock = mock.clock(on)
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    calls.push(argv)
    // Linux pids here are under 1000; 7001 is Windows'.
    const each = (line: (pid: number) => string) => ran([...alive].filter(pid => pid < 1000).map(line).join('\n'))
    if (argv[0] === 'sh') return ran(isWsl ? '300\n/mnt/c/Windows/system32/netstat.exe\n' : '300\n')
    if (argv[0] === 'netstat.exe') return ran(alive.has(7001) ? NETSTAT : '')
    if (argv[0] === 'powershell.exe') return ran(CIM)
    if (argv[0] === 'taskkill.exe') return ran('SUCCESS')
    if (argv[0] === 'kill') return ran('')
    if (argv[0] === 'ps') return each(pid => `  ${pid} ${HOST[pid]?.command}`)
    if (argv.includes('cwd')) return each(pid => `p${pid}\nn${HOST[pid]?.cwd}`)
    if (argv.includes('-t')) return ran(argv.includes('-iTCP:8000') && alive.has(202) ? '202\n' : '')
    return each(pid => [`p${pid}`, ...(HOST[pid]?.sockets ?? []).map(socket => `n${socket}`)].join('\n'))
  })
  on('ui.toast', (_, e) => (toasts.push(e.text), { value: undefined }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return { alive, calls, toasts, clock }
}

const PANE = {
  plugin: 'ports',
  component: 'Pane',
  requestId: 'ports',
  props: { title: 'Ports', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

const RUN_PORTS = { command: 'ports', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const

describe('register', () => {
  test('/ports tells Claude names, ports and pids, never a command line', async ($, on) => {
    host(on)
    await $.session.start({ cwd: '/ws', surface: 'terminal', isInteractive: true })
    const { text } = await $.command.run(RUN_PORTS)
    expect(text).toBe(
      [
        '3 processes listening:',
        ':5173 vite · piano (pid 101)',
        ':8000 django runserver · shop (pid 202)',
        ':44909 Claude Code (pid 300, this session)',
      ].join('\n'),
    )
    expect(text).not.toContain('hush')
  })

  test('the pane names each listener, and the session itself has no Kill', async ($, on) => {
    host(on)
    await $.session.start({ cwd: '/ws', surface: 'terminal', isInteractive: true })
    await $.command.run(RUN_PORTS)
    for (const surface of ['terminal', 'desktop'] as const) {
      const pane = await $.ui.mount({ ...PANE, surface })
      expect(await pane.find({ type: 'Text', text: /:5173 vite · piano/ })).toBeDefined()
      expect(await pane.find({ type: 'Text', text: /:8000 django runserver · shop/ })).toBeDefined()
      expect(await pane.find({ type: 'Button', key: 'kill:101' })).toBeDefined()
      expect(await pane.find({ type: 'Button', key: 'kill:300' })).toBeUndefined()
      expect(await pane.find({ type: 'Text', text: /^this session$/ })).toBeDefined()
      await pane.unmount()
    }
  })

  test('Kill asks to confirm, checks the port is still held, then sends SIGTERM', async ($, on) => {
    const { alive, calls, toasts, clock } = host(on)
    await $.session.start({ cwd: '/ws', surface: 'desktop', isInteractive: true })
    await $.command.run(RUN_PORTS)
    const kills = () => calls.filter(argv => argv[0] === 'kill')

    const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await pane.press({ key: 'kill:202' })
    expect(kills()).toEqual([])
    await pane.press({ key: 'confirm:202' })
    await clock.advance(500)
    expect(calls).toContainEqual(['lsof', '-t', '-nP', '-iTCP:8000', '-sTCP:LISTEN'])
    expect(kills()).toEqual([['kill', '-TERM', '202']])

    // Still listening after SIGTERM: the next press offers, and sends, SIGKILL.
    expect(await pane.find({ type: 'Button', text: /^Force kill$/ })).toBeDefined()
    await pane.press({ key: 'kill:202' })
    await pane.press({ key: 'confirm:202' })
    await clock.advance(500)
    expect(kills().at(-1)).toEqual(['kill', '-KILL', '202'])

    // Gone, and its pid since freed: nothing is signalled.
    alive.delete(202)
    await pane.press({ key: 'kill:202' })
    await pane.press({ key: 'confirm:202' })
    await clock.advance(500)
    expect(kills()).toHaveLength(2)
    expect(toasts.at(-1)).toBe("Couldn't stop it: django runserver no longer listens on :8000")
    expect(await pane.find({ type: 'Text', text: /django/ })).toBeUndefined()
    await pane.unmount()
  })

  test('under WSL, Windows servers are listed and killed whole, system ones left out', { options: { hideProcesses: 'Vite' } }, async ($, on) => {
    const { calls, clock } = host(on, true)
    await $.session.start({ cwd: '/ws', surface: 'desktop', isInteractive: true })
    const { text } = await $.command.run(RUN_PORTS)
    expect(text).toBe(
      [
        '3 processes listening:',
        ':3000 next dev · blog (pid 7001, Windows)',
        ':8000 django runserver · shop (pid 202)',
        ':44909 Claude Code (pid 300, this session)',
      ].join('\n'),
    )

    // A pid's command line is asked of PowerShell once, not on every refresh.
    await $.command.run(RUN_PORTS)
    expect(calls.filter(argv => argv[0] === 'powershell.exe')).toHaveLength(1)

    const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await pane.press({ key: 'kill:win:7001' })
    await pane.press({ key: 'confirm:win:7001' })
    await clock.advance(500)
    expect(calls).toContainEqual(['taskkill.exe', '/F', '/T', '/PID', '7001'])
    expect(calls.some(argv => argv[0] === 'kill')).toBe(false)
    await pane.unmount()
  })
})
