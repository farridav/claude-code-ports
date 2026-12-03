# Security policy

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub instead: [open a security advisory](https://github.com/farridav/claude-code-ports/security/advisories/new).

Include what you found, how to reproduce it, and what an attacker could do with it. You'll get a reply within a week. Once a fix is released, the advisory is published with credit to you, unless you'd rather stay anonymous.

## Supported versions

Fixes go into the latest release only.

## What the mod can reach

The mod runs inside Claude Code with the permissions its hooks module is given. It:

- runs `lsof` and `ps` to list the TCP ports your user's processes listen on, with each process's command line and working folder. Nothing goes over the network.
- under WSL, runs `netstat.exe` and a read-only `Get-CimInstance Win32_Process` query in `powershell.exe` to do the same for Windows. The query names only the pids netstat listed.
- runs `kill`, or `taskkill.exe` on Windows, on a process only when you press Kill and then Confirm in the pane, after checking that process still holds the port. It never offers to kill the Claude Code session it runs in.

Command lines can carry secrets, so they stay in the pane. `/ports` tells Claude only the derived names, ports and process ids.
