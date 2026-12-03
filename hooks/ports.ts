import type { ProcessRunInit, ProcessRunResult } from 'claude-code'

import type { Listener } from '../types'

/** Process access, handed in by the hooks module. */
export type Run = (argv: readonly string[], init?: ProcessRunInit) => Promise<ProcessRunResult>

const RUN = { timeoutMs: 10_000 }

/** Runtimes whose own name says nothing: the script or module they run names the process. */
const INTERPRETER = /^(node|nodejs|python[\d.]*|pypy[\d.]*|bun|deno|ruby|perl|php|java)$/
/** A word that reads as a subcommand (`dev`, `runserver`), not an argument. */
const SUBCOMMAND = /^[a-z][a-z-]*$/
/** Path parts that say nothing of what a binary is: a version, or the folder holding versions. */
const VERSIONISH = /^(v?\d|versions?$)/
export const CLAUDE_CODE = 'Claude Code'
/** Names worth putting more plainly. */
const ALIAS: Record<string, string> = { claude: CLAUDE_CODE, 'ccd-cli': CLAUDE_CODE, manage: 'django' }

/** Windows' own services: always listening, never a dev server, and not the person's to kill. */
const WINDOWS_SYSTEM = new Set(['system', 'svchost', 'lsass', 'wininit', 'services', 'spoolsv', 'wslrelay', 'wslservice'])
/** Windows hands ports from here up to RPC and outgoing connections, never to a server someone started. */
const DYNAMIC_PORTS = 49152

const parts = (path: string) => path.split(/[\\/]/).filter(Boolean)
const base = (path: string) => parts(path).at(-1) ?? path
const unique = (ports: number[]) => [...new Set(ports)].sort((a, b) => a - b)
const portOf = (address: string) => Number(address.slice(address.lastIndexOf(':') + 1))
/** Command lines are drawn in the pane: control and format characters stay out of it. */
const printable = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, '')

/** The name a command line deserves: `vite`, `next dev`, `django runserver`, `uvicorn`, `Claude Code`. */
export function describe(command: string): string {
  // Windows quotes a program path with spaces in it; ps doesn't quote at all.
  const words = (command.trim().match(/"[^"]*"|\S+/g) ?? []).map(word => word.replaceAll('"', ''))
  while (words.length > 1 && /^\w+=/.test(words[0] ?? '')) words.shift()
  const [program = '', ...rest] = words
  let name = base(program).replace(/\.exe$/i, '').replace(/:$/, '')
  let args = rest
  if (VERSIONISH.test(name)) {
    // A versioned binary (`…/tool/2.1.3-abc`): the nearest folder that isn't a version names it.
    name = parts(program).reverse().find(part => !VERSIONISH.test(part)) ?? name
  }
  if (INTERPRETER.test(name)) {
    const module = args.indexOf('-m')
    const jar = args.indexOf('-jar')
    const at = module >= 0 ? module + 1 : jar >= 0 ? jar + 1 : args.findIndex(arg => !arg.startsWith('-') && arg !== 'run')
    const script = args[at]
    if (at < 0 || !script) return name
    name = base(script).replace(/\.(m?js|cjs|ts|py|rb|jar|php)$/, '')
    args = args.slice(at + 1)
  }
  name = ALIAS[name] ?? name
  return args[0] && SUBCOMMAND.test(args[0]) ? `${name} ${args[0]}` : name
}

/** A command line without its program's folders: `chrome.exe --headless`, not `"C:\Program Files\…\chrome.exe" --headless`. */
export const shortCommand = (command: string) => command.replace(/^("[^"]*"|\S+)/, program => base(program.replaceAll('"', '')))

/** `lsof -F pn` output as pid → each `n` field it lists. */
function fieldsByPid(stdout: string): Map<number, string[]> {
  const found = new Map<number, string[]>()
  let pid = 0
  for (const line of stdout.split('\n')) {
    if (line.startsWith('p')) found.set((pid = Number(line.slice(1))), found.get(pid) ?? [])
    else if (line.startsWith('n') && pid) found.get(pid)?.push(line.slice(1))
  }
  return found
}

/** Every TCP port a process of this user listens on, named for what it runs and where. */
export async function listListeners(run: Run): Promise<Listener[]> {
  // lsof exits 1 when nothing listens; a missing lsof rejects.
  const sockets = await run(['lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn'], RUN)
  const ports = new Map<number, number[]>()
  for (const [pid, names] of fieldsByPid(sockets.stdout)) {
    ports.set(pid, unique(names.map(portOf).filter(port => port > 0)))
  }
  if (ports.size === 0) return []

  const pids = [...ports.keys()].join(',')
  const [ps, cwd] = await Promise.all([
    run(['ps', '-o', 'pid=,args=', '-p', pids], RUN),
    run(['lsof', '-a', '-p', pids, '-d', 'cwd', '-Fpn'], RUN),
  ])
  const commands = new Map<number, string>()
  for (const line of ps.stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line)
    if (match) commands.set(Number(match[1]), printable(match[2] ?? ''))
  }
  const folders = fieldsByPid(cwd.stdout)

  return [...ports]
    .map(([pid, listening]) => {
      const command = commands.get(pid) ?? ''
      const folder = folders.get(pid)?.[0]
      return {
        id: String(pid),
        pid,
        isWindows: false,
        isAdmin: false,
        name: command ? describe(command) : 'unknown',
        project: folder && folder !== '/' ? base(folder) : null,
        ports: listening,
        command,
      }
    })
}

/** Pids 0 and 4 are Windows' Idle and System: nothing anyone can stop. */
const WINDOWS_KERNEL_PID = 4

/** Windows' listening TCP ports by pid, from `netstat -ano`. A listening socket's foreign port is 0, in every language. */
async function windowsPorts(run: Run): Promise<Map<number, number[]>> {
  const ports = new Map<number, number[]>()
  for (const line of (await run(['netstat.exe', '-ano', '-p', 'TCP'], RUN)).stdout.split('\n')) {
    const [, local = '', foreign = '', , pid = ''] = line.trim().split(/\s+/)
    const port = portOf(local)
    if (!foreign.endsWith(':0') || !(port > 0) || port >= DYNAMIC_PORTS || Number(pid) <= WINDOWS_KERNEL_PID) continue
    ports.set(Number(pid), [...(ports.get(Number(pid)) ?? []), port])
  }
  for (const [pid, each] of ports) ports.set(pid, unique(each))
  return ports
}

/**
 * Image name and command line by pid, kept while each pid still listens: a process's command line never changes,
 * and PowerShell takes half a second to start, so it runs only for pids not seen before.
 */
const windowsProcesses = new Map<number, { image: string; command: string }>()

/**
 * Every TCP port a Windows process listens on, seen from WSL. Windows has no working folder to read, so the
 * project is the folder holding the `node_modules` or virtualenv its command runs from, when it has one.
 */
export async function listWindowsListeners(run: Run): Promise<Listener[]> {
  const ports = await windowsPorts(run)
  for (const pid of windowsProcesses.keys()) if (!ports.has(pid)) windowsProcesses.delete(pid)
  const unseen = [...ports.keys()].filter(pid => !windowsProcesses.has(pid))
  if (unseen.length > 0) {
    const filter = unseen.map(pid => `ProcessId=${pid}`).join(' OR ')
    const script = `Get-CimInstance Win32_Process -Filter '${filter}' | ForEach-Object { "$($_.ProcessId)\`t$($_.Name)\`t$($_.CommandLine)" }`
    const cim = await run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script], RUN)
    for (const line of cim.stdout.split('\n')) {
      const [pid = '', image = '', command = ''] = line.split('\t').map(printable)
      if (ports.has(Number(pid))) windowsProcesses.set(Number(pid), { image, command })
    }
  }

  return [...ports].flatMap(([pid, listening]) => {
    const { image = '', command = '' } = windowsProcesses.get(pid) ?? {}
    // An elevated process's command line can't be read without admin: its image name will do.
    const name = describe(command || image || 'unknown')
    if (WINDOWS_SYSTEM.has(name.toLowerCase())) return []
    const project = /[\\/]([^\\/]+)[\\/](?:node_modules|\.?venv)[\\/]/i.exec(command)?.[1] ?? null
    return [{ id: `win:${pid}`, pid, isWindows: true, isAdmin: !command, name, project, ports: listening, command: command || image }]
  })
}

/** The pids listening on a port now. */
async function holdersOf(run: Run, port: number, isWindows: boolean): Promise<number[]> {
  if (isWindows) return [...(await windowsPorts(run))].filter(([, ports]) => ports.includes(port)).map(([pid]) => pid)
  return (await run(['lsof', '-t', '-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], RUN)).stdout.split('\n').map(Number)
}

/**
 * Stops a listener, once it still holds its port: a pid freed since the listing could belong to something else
 * by now. On Linux, SIGTERM, or SIGKILL when forced. On Windows always the whole tree, forced: taskkill's gentle
 * close reaches only windows, which a console server has none of. Resolves null, or why it didn't.
 */
export async function stopListener(run: Run, listener: Listener, isForced: boolean): Promise<string | null> {
  const port = listener.ports[0] ?? 0
  if (!(await holdersOf(run, port, listener.isWindows)).includes(listener.pid)) return `${listener.name} no longer listens on :${port}`
  const pid = String(listener.pid)
  const argv = listener.isWindows ? ['taskkill.exe', '/F', '/T', '/PID', pid] : ['kill', isForced ? '-KILL' : '-TERM', pid]
  const killed = await run(argv, RUN)
  return killed.exitCode === 0 ? null : (killed.stderr || killed.stdout).trim() || `exited ${killed.exitCode}`
}

/** The Claude Code session the mod runs in, which the pane never offers to kill. */
export const isSelf = (listener: Listener, selfPid: number) => !listener.isWindows && listener.pid === selfPid

/** `:5173 vite · piano-learner (pid 1234)`: what Claude may see, never the command line. */
export function summary(listener: Listener, selfPid: number): string {
  const ports = listener.ports.map(port => `:${port}`).join(' ')
  const project = listener.project ? ` · ${listener.project}` : ''
  const notes = [`pid ${listener.pid}`, listener.isWindows && 'Windows', isSelf(listener, selfPid) && 'this session']
  return `${ports} ${listener.name}${project} (${notes.filter(Boolean).join(', ')})`
}

export const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : noun.endsWith('s') ? 'es' : 's'}`
