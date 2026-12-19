#!/usr/bin/env bun
/**
 * A Claude Code hook: tells the person's Orknux what this session is doing
 * while an Orknux chat waits on it, so the chat shows "Claude Code is running
 * Bash..." rather than nothing, and a turn Claude finished without replying
 * ends there and then instead of at the timeout.
 *
 * Run as `bun activity.ts start|end|failed|stop` with the hook's JSON on stdin,
 * from hooks/hooks.json: PreToolUse is start, PostToolUse is end,
 * PostToolUseFailure is failed, Stop is stop. It
 * posts to /api/claude/activity with the plugin's own credential, the one in
 * ~/.claude/channels/orknux/.env.
 *
 * It says something only where both hold:
 * - this session is the one hearing the Orknux channel - it called the
 *   plugin's orknux_heard or reply tool, which only that session can, and the
 *   session is remembered by its id from then on; Claude Code runs this hook in
 *   every session the plugin is enabled in, with the channel or without;
 * - a chat is waiting on it - the plugin writes turn.json when it hands Claude
 *   a message and removes it when Claude replies.
 *
 * It never fails a tool call and never stops Claude stopping: whatever goes
 * wrong - no server, a refusal, an Orknux older than this door (404) - it says
 * nothing, prints nothing and exits 0, within a second and a half.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'

const STATE_DIR = process.env.ORKNUX_STATE_DIR
  ?? join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'channels', 'orknux')
const TURN_FILE = join(STATE_DIR, 'turn.json')
const SESSIONS_DIR = join(STATE_DIR, 'sessions')
/** A chat waiting longer than this is not waiting any more: Orknux gave up on it long before. */
const TURN_KEPT_MS = 2 * 3600 * 1000
/** Sessions that heard the channel are forgotten after this; one still running hears the next check and is remembered again. */
const SESSION_KEPT_MS = 30 * 24 * 3600 * 1000
/** As long as one tool call is held up by telling Orknux about it. */
const POST_MS = 1_500
const SUMMARY_LENGTH = 200

/** A pairing code as Orknux shows it: not a credential yet, so nothing to post with. */
const PAIRING_CODE = /^[A-HJ-NP-Za-hj-np-z2-9]{3}-?[A-HJ-NP-Za-hj-np-z2-9]{3}$/
/**
 * The plugin's tools that talk to the channel itself, as Claude Code names them: not news to the person, and
 * reply, ask and orknux_heard are called only by the session hearing the channel. orknux_tools and orknux_call are work done
 * in Orknux, and are reported like any tool.
 */
const OWN_TOOL = /^mcp__(?:plugin_)?[A-Za-z0-9_-]*orknux[A-Za-z0-9_-]*__(reply|ask|orknux_heard|orknux_connect)$/
const HEARING_TOOL = /__(reply|ask|orknux_heard)$/

type HookInput = {
  session_id?: unknown
  tool_name?: unknown
  tool_input?: unknown
  tool_use_id?: unknown
}

/** ORKNUX_URL or ORKNUX_TOKEN, from the environment or the plugin's .env, as the plugin reads them. */
function setting(name: string): string {
  const set = process.env[name]
  if (set !== undefined && set.trim() !== '') return set.trim()
  const file = join(STATE_DIR, '.env')
  if (!existsSync(file)) return ''
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && m[1] === name) return m[2].replace(/^["']|["']$/g, '')
  }
  return ''
}

/** A session id as a file name: Claude Code's are UUIDs, and anything else is made one. */
function sessionFile(session: string): string | null {
  const safe = session.replace(/[^A-Za-z0-9_-]/g, '')
  return safe === '' ? null : join(SESSIONS_DIR, safe)
}

function hears(session: string): boolean {
  const file = sessionFile(session)
  return file !== null && existsSync(file)
}

function remember(session: string) {
  const file = sessionFile(session)
  if (file === null) return
  mkdirSync(SESSIONS_DIR, { recursive: true })
  writeFileSync(file, String(Date.now()))
}

/** Sessions remembered long ago, forgotten: run when a turn stops, which is rare enough to be cheap. */
function forgetOld() {
  if (!existsSync(SESSIONS_DIR)) return
  const before = Date.now() - SESSION_KEPT_MS
  for (const name of readdirSync(SESSIONS_DIR)) {
    const file = join(SESSIONS_DIR, name)
    if (statSync(file).mtimeMs < before) unlinkSync(file)
  }
}

/** The chat waiting on this session now, or null where none is. */
function waitingChat(): string | null {
  if (!existsSync(TURN_FILE)) return null
  const open = JSON.parse(readFileSync(TURN_FILE, 'utf8')) as { chat_id?: unknown; at?: unknown }
  const at = Number(open.at ?? 0)
  if (!Number.isFinite(at) || Date.now() - at > TURN_KEPT_MS) return null
  const chat = String(open.chat_id ?? '')
  return chat === '' ? null : chat
}

/** One line saying what a tool was asked to do: the command, the file, the search, the address. */
export function summary(input: unknown): string {
  if (input === null || typeof input !== 'object') return ''
  const held = input as Record<string, unknown>
  const named = ['command', 'file_path', 'notebook_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt']
    .map((key) => held[key])
    .find((value) => typeof value === 'string' && value.trim() !== '')
  const said = typeof named === 'string' ? named : (Object.values(held).find((value) => typeof value === 'string') as string | undefined) ?? ''
  const line = said.replace(/\s+/g, ' ').trim()
  return line.length > SUMMARY_LENGTH ? line.slice(0, SUMMARY_LENGTH - 1) + '…' : line
}

export async function main(phase: string, input: HookInput) {
  const session = String(input.session_id ?? '')
  const tool = String(input.tool_name ?? '')
  // The plugin's own tools are how this session shows it hears the channel - and are not news to the person.
  if (OWN_TOOL.test(tool)) {
    if (phase === 'start' && HEARING_TOOL.test(tool)) remember(session)
    return
  }
  if (!hears(session)) return
  const chat = waitingChat()
  if (phase === 'stop') {
    forgetOld()
    // Said once: the turn is over either way, and a later stop has nothing waiting on it.
    if (existsSync(TURN_FILE)) unlinkSync(TURN_FILE)
  }
  if (chat === null) return
  const server = setting('ORKNUX_URL').replace(/\/+$/, '')
  const token = setting('ORKNUX_TOKEN')
  if (server === '' || token === '' || PAIRING_CODE.test(token)) return
  await fetch(`${server}/api/claude/activity`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      phase,
      id: String(input.tool_use_id ?? ''),
      tool: phase === 'stop' ? '' : tool,
      summary: phase === 'start' ? summary(input.tool_input) : '',
      chat_id: chat,
    }),
    signal: AbortSignal.timeout(POST_MS),
  })
  // Whatever Orknux answered - 204, 404 from one with nothing waiting or too old to know this door - is not this hook's to act on.
}

if (import.meta.main) {
  const phase = ['start', 'end', 'failed', 'stop'].includes(process.argv[2] ?? '') ? process.argv[2]! : ''
  try {
    const input = JSON.parse((await Bun.stdin.text()) || '{}') as HookInput
    if (phase !== '') await main(phase, input)
  } catch {
    // Never the tool call's problem, nor Claude's.
  }
  process.exit(0)
}
