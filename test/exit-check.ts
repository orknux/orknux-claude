/**
 * The plugin goes when Claude Code does. Spawned over stdio and pointed at a
 * stub Orknux, it answers the channel check and starts asking for messages;
 * then its stdin is closed - Claude Code exiting, or a window closed, which on
 * Windows kills no child - and it has to exit, not keep asking.
 *
 * A plugin left running kept polling with nobody to tell: the next message a
 * person wrote was taken by it, written to a pipe nobody read, and was gone,
 * while Orknux showed it as handed over. Orknux keeps one queue per person, so
 * it took its turn with the live session's poll.
 *
 *   test/run.sh
 */
import { spawn } from 'child_process'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

let polls = 0
const stub = Bun.serve({
  port: 0,
  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === '/api/client/compatibility') return Response.json({ compatible: true })
    if (url.pathname === '/api/claude/next') {
      polls++
      await Bun.sleep(300)
      return new Response(null, { status: 204 })
    }
    return new Response(null, { status: 404 })
  },
})

const script = process.argv[2] ?? join(import.meta.dir, '..', 'server.ts')
const plugin = spawn('bun', [script], {
  env: { ...process.env, ORKNUX_STATE_DIR: mkdtempSync(join(tmpdir(), 'orknux-exit-')), ORKNUX_URL: `http://127.0.0.1:${stub.port}`, ORKNUX_TOKEN: 'orkx_test' },
  stdio: ['pipe', 'pipe', 'inherit'],
})
let exited: number | null | undefined
plugin.on('exit', (code) => (exited = code))

const send = (message: unknown) => plugin.stdin.write(JSON.stringify(message) + '\n')
let buffered = ''
plugin.stdout.on('data', (chunk) => {
  buffered += chunk
  for (let at = buffered.indexOf('\n'); at >= 0; at = buffered.indexOf('\n')) {
    const line = buffered.slice(0, at)
    buffered = buffered.slice(at + 1)
    if (line.trim() === '') continue
    const said = JSON.parse(line)
    if (said.id === 1) send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    if (said.method === 'notifications/claude/channel' && said.params?.meta?.check === 'heard') {
      send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'orknux_heard', arguments: {} } })
    }
  }
})
send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'exit-check', version: '1' } } })

function fail(why: string): never {
  console.error(`FAIL: ${why}`)
  plugin.kill('SIGKILL')
  process.exit(1)
}

const until = Date.now() + 10_000
while (polls === 0) {
  if (Date.now() > until) fail('the plugin never asked for messages after answering the check')
  await Bun.sleep(50)
}

// Claude Code goes: its end of the pipes closes, and nobody kills the plugin.
plugin.stdin.end()
const closed = Date.now()
while (exited === undefined && Date.now() - closed < 3_000) await Bun.sleep(50)
if (exited === undefined) fail(`the plugin was still running 3 s after its stdin closed, and had asked for messages ${polls} times`)
const asked = polls
await Bun.sleep(700)
if (polls !== asked) fail('the plugin asked for messages after it exited')
console.log(`ok: the plugin exited (${exited}) when its stdin closed, and asked for nothing more`)
stub.stop(true)
process.exit(0)
