/** A process listening on one or more TCP ports. */
export type Listener = {
  /** The pid, or `win:<pid>` for a Windows process seen from WSL: the two count pids apart. */
  id: string
  pid: number
  isWindows: boolean
  /** A Windows process whose command line couldn't be read: elevated, so taskkill without admin can't stop it. */
  isAdmin: boolean
  /** What it runs, from its command line: `vite`, `django runserver`, `Claude Code`. */
  name: string
  /** Its working folder's name, most often the project it serves; null when unknown or `/`. */
  project: string | null
  /** Ascending, each once however many addresses it listens on. */
  ports: number[]
  /** Its full command line, drawn in the pane only: it can carry secrets. */
  command: string
}

declare module 'claude-code' {
  interface PluginState {
    ports: {
      listeners: Shaped<Listener[]>
      /** Why the last listing failed, or null. */
      error: string | null
      /** The listener id whose Kill awaits a Confirm, or null. */
      confirming: string | null
      /** Listener ids sent SIGTERM; one still listening is offered a force kill. */
      terminated: string[]
      /** Epoch ms of the last finished listing, or null before the first. */
      checkedAt: number | null
    }
  }
}
