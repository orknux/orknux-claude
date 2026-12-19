/**
 * The activity hook as Claude Code runs it: a command with the hook's JSON on
 * stdin, against a stub of the Orknux door. Checks it reports a tool starting
 * and ending and the turn stopping - only from the session hearing the channel,
 * only while a chat waits on it - and that nothing it meets ever fails the tool
 * call: no server, a slow one, an older one, a pairing code, nonsense on stdin.
 * The server's half is ClaudeCodeChatsTest.
 *
 *   test/run.sh
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { summary } from '../hooks/activity.ts'

const TOKEN = 'orkxc_hooks'
const posted: { path: string; body: any; auth: string | null }[] = []
let answer = 204
let delay = 0
let failures = 0
const check = (what: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? ' - ' + detail : ''}`)
  if (!ok) failures++
}

const stub = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(req) {
    const url = new URL(req.url)
    posted.push({ path: url.pathname, body: await req.json().catch(() => null), auth: req.headers.get('authorization') })
    if (delay > 0) await Bun.sleep(delay)
    return new Response(null, { status: answer })
  },
})
const SERVER = `http://127.0.0.1:${stub.port}`

const STATE = mkdtempSync(join(tmpdir(), 'orknux-hooks-'))
writeFileSync(join(STATE, '.env'), `ORKNUX_URL=${SERVER}\nORKNUX_TOKEN=${TOKEN}\n`)
const TURN = join(STATE, 'turn.json')
const waiting = (chat: string, at = Date.now()) => writeFileSync(TURN, JSON.stringify({ chat_id: chat, at }))

const CHANNEL = '6f1c1e2a-0b7d-4d1e-9a51-6c2b8f0e4a11'
const OTHER = '0d2b6a91-55c3-4e57-8f0a-2a9d1b7c3e22'

/** Runs the hook once, as Claude Code would; answers what it printed, its exit code and how long it took. */
async function hook(phase: string, input: unknown, env: Record<string, string> = {}) {
  const begun = Date.now()
  const run = Bun.spawn(['bun', 'hooks/activity.ts', phase], {
    stdin: new Blob([typeof input === 'string' ? input : JSON.stringify(input)]),
    stdout: 'pipe',
    stderr: 'pipe',
    // The plugin's state directory, and nothing of the person's own: ORKNUX_URL and ORKNUX_TOKEN come from its .env.
    env: { PATH: process.env.PATH ?? '', HOME: STATE, ORKNUX_STATE_DIR: STATE, ...env },
  })
  const code = await run.exited
  return { code, out: await new Response(run.stdout).text(), err: await new Response(run.stderr).text(), millis: Date.now() - begun }
}

const bash = (session: string, id = 'toolu_1') => ({
  session_id: session,
  hook_event_name: 'PreToolUse',
  tool_name: 'Bash',
  tool_input: { command: 'ls -la\n  /tmp', description: 'List files' },
  tool_use_id: id,
})

// A session that never showed it hears the channel says nothing, even with a chat waiting.
waiting('12')
let ran = await hook('start', bash(OTHER))
check('a session without the channel reports nothing', posted.length === 0 && ran.code === 0, JSON.stringify(posted))

// The channel check's tool marks the session; the call itself is not reported.
ran = await hook('start', { session_id: CHANNEL, tool_name: 'mcp__plugin_orknux_orknux__orknux_heard', tool_input: {}, tool_use_id: 'toolu_h' })
check('the channel check marks the session that answered it', existsSync(join(STATE, 'sessions', CHANNEL)) && posted.length === 0)
await hook('end', { session_id: CHANNEL, tool_name: 'mcp__plugin_orknux_orknux__orknux_heard', tool_input: {}, tool_use_id: 'toolu_h' })
check('the plugin\'s own tools are not reported', posted.length === 0)

ran = await hook('start', bash(CHANNEL))
const started = posted.shift()
check('a tool starting is posted to the activity door', started?.path === '/api/claude/activity', JSON.stringify(started))
check('with the plugin\'s own credential', started?.auth === `Bearer ${TOKEN}`, String(started?.auth))
check(
  'saying the phase, the tool, its id, one line of what it does, and the chat waiting',
  started?.body?.phase === 'start' && started.body.tool === 'Bash' && started.body.id === 'toolu_1' &&
    started.body.summary === 'ls -la /tmp' && started.body.chat_id === '12',
  JSON.stringify(started?.body),
)
check('and printing nothing, exiting 0', ran.code === 0 && ran.out === '', `${ran.code} ${JSON.stringify(ran.out)}`)

await hook('end', { ...bash(CHANNEL), hook_event_name: 'PostToolUse', tool_response: { stdout: 'a\nb' } })
const ended = posted.shift()
check('a tool ending is posted with its id', ended?.body?.phase === 'end' && ended.body.id === 'toolu_1' && ended.body.summary === '', JSON.stringify(ended?.body))

await hook('failed', { ...bash(CHANNEL, 'toolu_f'), hook_event_name: 'PostToolUseFailure', error: 'exit 1' })
const failedOne = posted.shift()
check('a tool failing is posted as failed', failedOne?.body?.phase === 'failed' && failedOne.body.id === 'toolu_f', JSON.stringify(failedOne?.body))

await hook('start', { session_id: CHANNEL, tool_name: 'mcp__plugin_orknux_orknux__orknux_call', tool_input: { workspace_id: '3', name: 'orknux_document' }, tool_use_id: 'toolu_2' })
check('work done in Orknux through the plugin is reported like any tool', posted.shift()?.body?.tool === 'mcp__plugin_orknux_orknux__orknux_call')

// The reply tool marks a session too, as only the channel's session can call it.
const REPLIED = '9a3e7c10-1f2b-4c3d-8e4f-5a6b7c8d9e00'
await hook('start', { session_id: REPLIED, tool_name: 'mcp__plugin_orknux_orknux__reply', tool_input: { chat_id: '12', text: 'hi' }, tool_use_id: 'toolu_r' })
check('a reply marks its session, and is not reported', existsSync(join(STATE, 'sessions', REPLIED)) && posted.length === 0)

// Nothing waiting: nothing to tell.
writeFileSync(TURN, '')
await hook('start', bash(CHANNEL))
check('a broken turn file says nothing, and fails nothing', posted.length === 0)
waiting('12', Date.now() - 3 * 3600 * 1000)
await hook('start', bash(CHANNEL))
check('a chat waiting for hours is not waiting any more', posted.length === 0)

// Stop: said once, for the chat waiting, and the turn is over for the hook too.
waiting('12')
ran = await hook('stop', { session_id: CHANNEL, hook_event_name: 'Stop', stop_hook_active: false })
const stopped = posted.shift()
check('a turn stopping is posted for the chat waiting', stopped?.body?.phase === 'stop' && stopped.body.chat_id === '12', JSON.stringify(stopped?.body))
check('a stop prints nothing, so it never keeps Claude going', ran.code === 0 && ran.out === '')
check('and the chat is not waiting on this session any more', !existsSync(TURN))
await hook('stop', { session_id: CHANNEL, hook_event_name: 'Stop' })
check('a second stop has nothing to say', posted.length === 0)

// An Orknux that does not know the door, or has nothing waiting: 404, ignored.
waiting('12')
answer = 404
ran = await hook('start', bash(CHANNEL, 'toolu_3'))
check('an older Orknux (404) fails nothing', posted.length === 1 && ran.code === 0 && ran.out === '' && ran.err === '', `${ran.code} ${ran.err}`)
posted.length = 0
answer = 204

// A slow Orknux holds a tool call up for a second and a half at most.
delay = 5_000
ran = await hook('start', bash(CHANNEL, 'toolu_4'))
check('a slow Orknux is given up on quickly', ran.code === 0 && ran.millis < 4_000, `${ran.millis} ms`)
delay = 0
posted.length = 0

// No server at all.
ran = await hook('start', bash(CHANNEL, 'toolu_5'), { ORKNUX_URL: 'http://127.0.0.1:1' })
check('no Orknux there fails nothing', ran.code === 0 && ran.out === '' && ran.err === '', ran.err)

// A pairing code is not a credential yet.
ran = await hook('start', bash(CHANNEL, 'toolu_6'), { ORKNUX_TOKEN: 'K7P-4QX' })
check('a pairing code posts nothing', posted.length === 0 && ran.code === 0)

// Nonsense on stdin, no phase, an unknown phase.
for (const [phase, input] of [['start', 'not json'], ['', bash(CHANNEL)], ['dance', bash(CHANNEL)]] as const) {
  ran = await hook(phase, input)
  check(`"${phase}" with ${typeof input === 'string' ? 'nonsense' : 'a tool'} fails nothing and posts nothing`, ran.code === 0 && ran.out === '' && posted.length === 0)
}

// hooks.json: the three events, each running this script with its phase, under the plugin's own root.
const hooks = JSON.parse(readFileSync('hooks/hooks.json', 'utf8')).hooks
for (const [event, phase] of [['PreToolUse', 'start'], ['PostToolUse', 'end'], ['PostToolUseFailure', 'failed'], ['Stop', 'stop']]) {
  const command: string = hooks?.[event]?.[0]?.hooks?.[0]?.command ?? ''
  check(`hooks.json runs the hook on ${event} as ${phase}`, command.includes('${CLAUDE_PLUGIN_ROOT}/hooks/activity.ts') && command.endsWith(` ${phase}`), command)
}

check('a long command is cut to one short line', summary({ command: 'x'.repeat(500) }).length === 200)
check('a file tool is summed up by its file', summary({ file_path: '/src/a.ts', content: 'long' }) === '/src/a.ts')

stub.stop(true)
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
