import { expect, test } from 'claude-code/testing'

import { describe } from '../hooks/ports'

test('describe names a process for what it runs, not the runtime running it', () => {
  const cases: [string, string][] = [
    ['node /home/sam/piano/node_modules/.bin/vite --port 5173', 'vite'],
    ['node /home/sam/site/node_modules/next/dist/bin/next dev', 'next dev'],
    ['node --inspect /home/sam/api/node_modules/vite/bin/vite.js', 'vite'],
    ['/home/sam/shop/.venv/bin/python manage.py runserver 0.0.0.0:8000', 'django runserver'],
    ['python3 -m http.server 8000', 'http.server'],
    ['/usr/bin/python3.12 -m uvicorn main:app --reload', 'uvicorn'],
    ['/home/sam/api/.venv/bin/uvicorn main:app', 'uvicorn'],
    ['java -Xmx1g -jar /opt/kafka/server.jar', 'server'],
    ['NODE_ENV=development node server.js', 'server'],
    ['hugo server -D', 'hugo server'],
    ['/usr/sbin/postgres -D /var/lib/postgresql/data', 'postgres'],
    ['/home/sam/.claude/remote/ccd-cli/2.1.334-dd2480e155ad --output-format stream-json', 'Claude Code'],
    ['/home/sam/.local/bin/claude', 'Claude Code'],
    ['/opt/ollama/1.4.2/bin/ollama serve', 'ollama serve'],
    ['/home/sam/.local/share/claude/versions/2.1.334', 'Claude Code'],
    ['/opt/tool/2.0.1-abc', 'tool'],
    ['"C:\\Program Files\\nodejs\\node.exe" C:\\code\\blog\\node_modules\\vite\\bin\\vite.js', 'vite'],
    ['C:\\Users\\sam\\AppData\\Roaming\\Spotify\\SpotifyLauncher.exe --autostart', 'SpotifyLauncher'],
    ['usbipd.exe', 'usbipd'],
    ['node', 'node'],
  ]
  for (const [command, name] of cases) expect(describe(command)).toBe(name)
})
