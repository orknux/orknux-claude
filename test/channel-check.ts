/**
 * The plugin as Claude Code runs it: spawned over stdio by an MCP client,
 * pointed at a stub of the Orknux door. Checks each of the four things it does:
 * a message from Orknux becomes a <channel> event, the reply tool posts back,
 * an approval request is shown in Orknux, and a verdict from Orknux goes back
 * to Claude Code. The server's half is ClaudeCodeChatsTest.
 *
 *   test/run.sh
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const TOKEN = 'orkx_test'
/** What the pairing link's code is traded for: a second person's credential, to see the live poll move over. */
const SECOND = 'orkxc_second'
const polls: string[] = []
const commands: unknown[] = []
const posted: { path: string; body: any; auth: string | null }[] = []
const mcpCalls: string[] = []
const paired: any[] = []
const STATE = mkdtempSync(join(tmpdir(), 'orknux-state-'))
const FILES = mkdtempSync(join(tmpdir(), 'orknux-files-'))
const pollUrls: string[] = []
/** The stub's files, by link: what each answers, and with whose credential it was asked for. */
const served = new Map<string, { status: number; body?: string; type?: string }>([
  ['/api/claude/files/report', { status: 200, body: '%PDF-1.4 the report', type: 'application/pdf' }],
  ['/api/claude/files/report-again', { status: 200, body: 'the second report', type: 'application/pdf' }],
  ['/api/claude/files/used', { status: 410 }],
  ['/api/claude/files/older', { status: 404 }],
])
const fetchedWith: string[] = []
const historyAsked: string[] = []
// A file downloaded eight days ago, and one yesterday: the first goes when the plugin starts, the second stays.
mkdirSync(join(FILES, '9'), { recursive: true })
writeFileSync(join(FILES, '9', 'old.txt'), 'old')
utimesSync(join(FILES, '9', 'old.txt'), new Date(Date.now() - 8 * 86_400_000), new Date(Date.now() - 8 * 86_400_000))
writeFileSync(join(FILES, '9', 'recent.txt'), 'recent')
utimesSync(join(FILES, '9', 'recent.txt'), new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000))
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
    if (url.pathname === '/api/client/compatibility') return Response.json({ compatible: true })
    if (url.pathname === '/api/clients/pair' && req.method === 'POST') {
      const asked = (await req.json()) as any
      paired.push(asked)
      const code = asked.code.toUpperCase().replace('-', '')
      return code === 'K7P4QX'
        ? Response.json({ credential: TOKEN, user: 'alice' })
        : code === 'U7NHQE'
          ? Response.json({ credential: SECOND, user: 'bob' })
          : Response.json({ error: 'That pairing code is not valid.' }, { status: 400 })
    }
    const auth = req.headers.get('authorization')
    if (auth !== `Bearer ${TOKEN}` && auth !== `Bearer ${SECOND}`) return new Response(null, { status: 401 })
    if (url.pathname === '/api/claude/hello') return Response.json({ user: auth === `Bearer ${SECOND}` ? 'bob' : 'alice' })
    // The workspace's MCP server, as Orknux answers it: JSON-RPC over POST, no stream.
    if (url.pathname === '/mcp/7') {
      if (req.method !== 'POST') return new Response(null, { status: 405 })
      const rpc = (await req.json()) as any
      if (rpc.id === undefined) return new Response(null, { status: 202 })
      const result =
        rpc.method === 'initialize'
          ? { protocolVersion: rpc.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'orknux', version: '1.3.6' } }
          : rpc.method === 'tools/list'
            ? { tools: [{ name: 'orknux_diagram', description: 'Reads a diagram.', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } }] }
            : rpc.method === 'tools/call'
              ? { content: [{ type: 'text', text: `called ${rpc.params.name} with ${JSON.stringify(rpc.params.arguments)}` }] }
              : null
      mcpCalls.push(rpc.method)
      return Response.json(result === null ? { jsonrpc: '2.0', id: rpc.id, error: { code: -32601, message: 'no' } } : { jsonrpc: '2.0', id: rpc.id, result })
    }
    if (url.pathname.startsWith('/api/claude/files/')) {
      fetchedWith.push(auth!)
      const file = served.get(url.pathname)
      if (!file) return new Response(null, { status: 404 })
      return new Response(file.body ?? null, { status: file.status, headers: file.type ? { 'Content-Type': file.type } : {} })
    }
    // The history door: chat 42's thread, a page at a time; any other chat - or an Orknux older than the door - answers 404.
    const thread = /^\/api\/claude\/chats\/([^/]+)\/messages$/.exec(url.pathname)
    if (thread && req.method === 'GET') {
      historyAsked.push(url.search)
      if (decodeURIComponent(thread[1]) !== '42') return new Response(null, { status: 404 })
      const lines = [
        { index: 0, role: 'user', text: 'plan the foundry', at: '2026-12-19T18:02:11.5+01:00', from: null, files: [] },
        { index: 1, role: 'assistant', text: 'The plan: three steps.', at: '2026-12-19T18:03:40+01:00', from: null, files: [] },
        { index: 2, role: 'user', text: 'and this drawing', at: '2026-12-19T18:05:00+01:00', from: null, files: ['mould.png'] },
      ]
      const before = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : lines.length
      const limit = Number(url.searchParams.get('limit') ?? 50)
      const start = Math.max(0, before - limit)
      return Response.json({ messages: lines.slice(start, before), more: start > 0, total: lines.length })
    }
    if (url.pathname === '/api/claude/next') {
      polls.push(auth!)
      pollUrls.push(url.search)
      const next = commands.shift()
      if (next) return Response.json(next)
      await Bun.sleep(100)
      return new Response(null, { status: 204 })
    }
    // The questions door: an Orknux older than it - or a place that draws no cards - answers 404, as chat "old" does here.
    if (url.pathname === '/api/claude/questions' && req.method === 'POST') {
      const body = (await req.json()) as any
      posted.push({ path: url.pathname, body, auth: req.headers.get('authorization') })
      if (body.chat_id === 'old') return new Response(null, { status: 404 })
      if (!Array.isArray(body.options) || body.options.length < 2) return new Response(null, { status: 400 })
      return Response.json({ question_id: '77' }, { status: 201 })
    }
    if (req.method === 'POST') {
      posted.push({ path: url.pathname, body: await req.json(), auth: req.headers.get('authorization') })
      return new Response(null, { status: url.pathname.endsWith('replies') && posted.at(-1)!.body.chat_id === 'nope' ? 404 : 204 })
    }
    return new Response(null, { status: 404 })
  },
})

const notifications: { method: string; params: any }[] = []
const client = new Client({ name: 'claude-code-stand-in', version: '0.0.0' })
client.fallbackNotificationHandler = async (n) => {
  notifications.push(n as any)
}
await client.connect(
  new StdioClientTransport({
    command: 'bun',
    // The bundle, which is what Claude Code starts: no install, no network.
    args: ['dist/server.js'],
    env: {
      ...process.env,
      ORKNUX_URL: `http://127.0.0.1:${stub.port}/`,
      // A pairing code, as Orknux shows it: traded for the session's own credential at start.
      ORKNUX_TOKEN: 'k7p-4qx',
      ORKNUX_STATE_DIR: STATE,
      ORKNUX_FILES_DIR: FILES,
    } as Record<string, string>,
  }),
)

const capabilities = client.getServerCapabilities() as any
check('it declares itself a channel, with approvals and tools', !!capabilities?.experimental?.['claude/channel'] && !!capabilities?.experimental?.['claude/channel/permission'] && !!capabilities?.tools)
check('it tells Claude to answer with the reply tool', (client.getInstructions() ?? '').includes('reply tool'))

const until = async (ok: () => boolean, ms = 5000) => {
  const end = Date.now() + ms
  while (!ok() && Date.now() < end) await Bun.sleep(25)
  return ok()
}

// The check: sent at start, and nothing collected until the session answers it - a Claude Code without the channel
// never does, and so never takes a message it would drop.
const isCheck = (n: { method: string; params: any }) => n.method === 'notifications/claude/channel' && n.params?.meta?.check === 'heard'
await until(() => notifications.some(isCheck))
check('it asks the session whether it hears the channel', notifications.some(isCheck), JSON.stringify(notifications))
await Bun.sleep(300)
check('and collects no messages until it is answered', polls.length === 0, `${polls.length} polls`)
const heardAnswer = await client.callTool({ name: 'orknux_heard', arguments: {} })
check('answered, it says heard', JSON.stringify(heardAnswer.content).includes('heard') && !heardAnswer.isError)
await until(() => polls.length > 0)
check('and starts collecting messages', polls.length > 0)

await until(() => paired.length > 0)
check('a pairing code is traded once, as Claude Code', paired.length === 1 && paired[0].client === 'ClaudeCode', JSON.stringify(paired))
await until(() => { try { return readFileSync(join(STATE, '.env'), 'utf8').includes(TOKEN) } catch { return false } })
check('and the credential replaces the code in the .env', (() => { try { const env = readFileSync(join(STATE, '.env'), 'utf8'); return env.includes(`ORKNUX_TOKEN=${TOKEN}`) && !env.includes('k7p') } catch { return false } })())

commands.push({ id: '1', action: 'message', arguments: { chat_id: '42', chat_title: 'Plans', workspace_id: '7', text: 'list the files' } })
await until(() => notifications.some((n) => n.method === 'notifications/claude/channel' && !isCheck(n)))
const event = notifications.find((n) => n.method === 'notifications/claude/channel' && !isCheck(n))
check('a message from Orknux becomes a channel event, with where it came from', event?.params?.content === 'list the files' && event?.params?.meta?.chat_id === '42' && event?.params?.meta?.chat_title === 'Plans' && event?.params?.meta?.workspace_id === '7', JSON.stringify(event))
const turnFile = join(STATE, 'turn.json')
await until(() => existsSync(turnFile))
check('and the activity hook is told which chat waits on this session', (() => { try { return JSON.parse(readFileSync(turnFile, 'utf8')).chat_id === '42' } catch { return false } })())

check('it tells Orknux it takes files, on every poll', pollUrls.length > 0 && pollUrls.every((q) => new URLSearchParams(q).get('capabilities')?.split(',').includes('files')), pollUrls.slice(-1).join())
check('a file downloaded over a week ago is removed at start, a newer one kept', !existsSync(join(FILES, '9', 'old.txt')) && existsSync(join(FILES, '9', 'recent.txt')))

const messages = () => notifications.filter((n) => n.method === 'notifications/claude/channel' && !isCheck(n))
const fetchesBefore = fetchedWith.length
commands.push({
  id: 'f1',
  action: 'message',
  arguments: {
    chat_id: '42', chat_title: 'Plans', workspace_id: '7', text: 'summarise this',
    files: [{ name: 'report.pdf', contentType: 'application/pdf', size: 19, url: '/api/claude/files/report' }],
  },
})
await until(() => messages().length === 2)
const withFile = messages()[1]
const reportPath = join(FILES, '42', 'report.pdf')
check('a file a message carries is downloaded into the chat\'s folder', existsSync(reportPath) && readFileSync(reportPath, 'utf8') === '%PDF-1.4 the report', reportPath)
check('with the plugin\'s own credential', fetchedWith.slice(fetchesBefore).every((a) => a === `Bearer ${TOKEN}`) && fetchedWith.length > fetchesBefore)
check('and Claude is told its full path, type and size under the text', withFile?.params?.content === `summarise this\n\nAttached: ${reportPath} (application/pdf, 19 B)`, JSON.stringify(withFile?.params?.content))
check('the files are not passed on as attributes', withFile?.params?.meta?.files === undefined && withFile?.params?.meta?.chat_id === '42')

commands.push({
  id: 'f2',
  action: 'message',
  arguments: {
    chat_id: '42', text: '',
    files: [
      { name: '../../report.pdf', contentType: 'application/pdf', size: 17, url: '/api/claude/files/report-again' },
      { name: 'gone.txt', contentType: 'text/plain', size: 3, url: '/api/claude/files/used' },
      { name: 'stray.txt', contentType: 'text/plain', size: 3, url: 'https://elsewhere.invalid/api/claude/files/report' },
    ],
  },
})
await until(() => messages().length === 3)
const second = String(messages()[2]?.params?.content ?? '')
const againPath = join(FILES, '42', 'report (2).pdf')
check('a name already there is kept, and the new file saved beside it', readFileSync(reportPath, 'utf8') === '%PDF-1.4 the report' && existsSync(againPath) && readFileSync(againPath, 'utf8') === 'the second report', second)
check('a name cannot climb out of the chat\'s folder', second.includes(`Attached: ${againPath} (application/pdf, 17 B)`), second)
check('a link used already is said as such, and the message still arrives', second.includes('Not downloaded: gone.txt (text/plain) - its link was used already or ran out'), second)
check('a link to anywhere but the connected Orknux is never fetched with the credential', second.includes('Not downloaded: stray.txt (text/plain) - its link is not on the Orknux this is connected to'), second)

// An Orknux older than files: it sends no files field, and what it does send arrives as it always did.
commands.push({ id: 'f3', action: 'message', arguments: { chat_id: '42', text: 'plain words', unknown_field: { nested: true } } })
await until(() => messages().length === 4)
check('a message with no files arrives as the text alone', messages()[3]?.params?.content === 'plain words', JSON.stringify(messages()[3]?.params))
commands.push({ id: 'f4', action: 'message', arguments: { chat_id: '42', text: 'with a file', files: [{ name: 'x.bin', url: '/api/claude/files/older' }] } })
await until(() => messages().length === 5)
check('a file whose link the server does not answer is said, not fatal', String(messages()[4]?.params?.content).includes('Not downloaded: x.bin (application/octet-stream) - Orknux answered 404'), String(messages()[4]?.params?.content))

// A channel the person is in, pushed by Orknux: a delivery that names them, then one that is only what was said.
check('it tells Orknux it takes channels, on every poll', pollUrls.length > 0 && pollUrls.every((q) => new URLSearchParams(q).get('capabilities')?.split(',').includes('channels')), pollUrls.slice(-1).join())
const beforeChannel = messages().length
commands.push({
  id: 'c1',
  action: 'channel',
  arguments: {
    chat_id: 'channel-9', chat_title: 'Agents', workspace_id: '7', from: 'channel', channel_id: '9', mention: 'true', count: '1', last: '4',
    text: 'Alice Admin: @Bob Builder the build is red',
  },
})
await until(() => messages().length === beforeChannel + 1)
const channelEvent = messages()[beforeChannel]
check('a channel message that names the person reaches the session as a channel event with who said it', String(channelEvent?.params?.content).includes('You were mentioned in the Orknux channel "Agents"') && String(channelEvent?.params?.content).includes('Alice Admin: @Bob Builder the build is red'), JSON.stringify(channelEvent?.params))
check('and says which channel, to reply to it', channelEvent?.params?.meta?.chat_id === 'channel-9' && channelEvent?.params?.meta?.from === 'channel' && channelEvent?.params?.meta?.mention === 'true' && channelEvent?.params?.meta?.chat_title === 'Agents', JSON.stringify(channelEvent?.params?.meta))
check('and is not a chat the activity hook reports to', (() => { try { return !existsSync(turnFile) || JSON.parse(readFileSync(turnFile, 'utf8')).chat_id !== 'channel-9' } catch { return true } })())
commands.push({
  id: 'c2',
  action: 'channel',
  arguments: { chat_id: 'channel-9', chat_title: 'Agents', from: 'channel', mention: 'false', count: '2', last: '6', text: 'Alice Admin: one\n\nCarol: two' },
})
await until(() => messages().length === beforeChannel + 2)
const batch = messages()[beforeChannel + 1]
check('what was only said there arrives as one event, the lines of it together', String(batch?.params?.content).startsWith('New in the Orknux channel "Agents":') && String(batch?.params?.content).includes('Alice Admin: one\n\nCarol: two') && batch?.params?.meta?.mention === 'false', JSON.stringify(batch?.params))
const channelReply = await client.callTool({ name: 'reply', arguments: { chat_id: 'channel-9', text: 'Looking at it.' } })
const channelPost = posted.filter((p) => p.path === '/api/claude/replies').at(-1)
check('Claude answers in the channel with the reply tool, to the same chat_id, signed with the token', !channelReply.isError && channelPost?.body?.chat_id === 'channel-9' && channelPost?.body?.text === 'Looking at it.' && channelPost?.auth === `Bearer ${TOKEN}`, JSON.stringify(channelPost))
check('the instructions tell Claude what a channel event is, and that it need not answer every line', (client.getInstructions() ?? '').includes('channel-...') && (client.getInstructions() ?? '').includes('Do not answer every line'))

const tools = await client.listTools()
check('it offers connecting, the workspace tools, the check, a reply tool, an ask tool and the history', tools.tools.map((t) => t.name).sort().join() === 'ask,history,orknux_call,orknux_connect,orknux_heard,orknux_tools,reply', tools.tools.map((t) => t.name).join())

const askTool = tools.tools.find((t) => t.name === 'ask')
check('the ask tool tells Claude to use it instead of a lettered list', String(askTool?.description ?? '').includes('instead') && String(askTool?.description ?? '').includes('answer with a letter'), askTool?.description)
check('and the instructions say so too', (client.getInstructions() ?? '').includes('ask tool') && (client.getInstructions() ?? '').includes('question_id'))

const listed = await client.callTool({ name: 'orknux_tools', arguments: { workspace_id: '7' } })
check("orknux_tools lists the workspace's own tools, from its MCP server", JSON.stringify(listed.content).includes('orknux_diagram') && !listed.isError, JSON.stringify(listed.content))
const called = await client.callTool({ name: 'orknux_call', arguments: { workspace_id: '7', name: 'orknux_diagram', arguments: { id: '3' } } })
check('orknux_call calls one of them as the person', JSON.stringify(called.content).includes('called orknux_diagram with {\\"id\\":\\"3\\"}') && mcpCalls.includes('initialize'), JSON.stringify(called.content))
const nowhere = await client.callTool({ name: 'orknux_tools', arguments: { workspace_id: 'x' } })
check('a workspace that is not a number is refused in words', !!nowhere.isError)
const replied = await client.callTool({ name: 'reply', arguments: { chat_id: '42', text: 'Here they are.' } })
const reply = posted.find((p) => p.path === '/api/claude/replies' && p.body?.chat_id === '42')
check('the reply tool posts to Orknux, signed with the token', reply?.body?.chat_id === '42' && reply?.body?.text === 'Here they are.' && reply?.auth === `Bearer ${TOKEN}`)
check('and tells Claude it was sent', JSON.stringify(replied.content).includes('sent') && !replied.isError)
check('and the chat no longer waits on this session, so the hook stops reporting to it', !existsSync(turnFile))
// A question with options: posted to the questions door, and the tool returns at once with its id.
commands.push({ id: 'q0', action: 'message', arguments: { chat_id: '42', text: 'set it up' } })
await until(() => existsSync(turnFile))
const options = [{ label: 'Postgres', description: 'What production runs' }, { label: 'SQLite' }]
const askedQ = await client.callTool({ name: 'ask', arguments: { chat_id: '42', question: 'Which database?', options } })
const question = posted.find((p) => p.path === '/api/claude/questions')
check('the ask tool posts the question and its options to Orknux, signed with the token', question?.body?.chat_id === '42' && question?.body?.question === 'Which database?' && JSON.stringify(question?.body?.options) === JSON.stringify(options) && question?.body?.multi_select === false && question?.body?.allow_other === true && question?.auth === `Bearer ${TOKEN}`, JSON.stringify(question?.body))
check('and returns at once with the question id, telling Claude the answer comes later', !askedQ.isError && JSON.stringify(askedQ.content).includes('question_id 77') && JSON.stringify(askedQ.content).includes('End your turn'), JSON.stringify(askedQ.content))
check('and the chat no longer waits on this session', !existsSync(turnFile))
const repliesBefore = posted.filter((p) => p.path === '/api/claude/replies').length
const tooFew = await client.callTool({ name: 'ask', arguments: { chat_id: '42', question: 'Go?', options: [{ label: 'Yes' }] } })
check('a question with one option is refused in words, and nothing is posted', !!tooFew.isError && posted.filter((p) => p.path === '/api/claude/questions').length === 1, JSON.stringify(tooFew.content))
// An Orknux without the door: the same question goes as a reply, lettered.
const fellBack = await client.callTool({ name: 'ask', arguments: { chat_id: 'old', question: 'Which database?', options, multi_select: true } })
const letteredReply = posted.filter((p) => p.path === '/api/claude/replies').slice(repliesBefore)[0]
check('an Orknux without question cards is asked in a reply, with lettered options', letteredReply?.body?.chat_id === 'old' && letteredReply?.body?.text === 'Which database?\n\n**a)** Postgres - What production runs\n**b)** SQLite\n\nAnswer with one or more letters, or in your own words.', JSON.stringify(letteredReply?.body))
check('and Claude is told the answer comes as a letter', !fellBack.isError && JSON.stringify(fellBack.content).includes('lettered'), JSON.stringify(fellBack.content))
// The answer, as Orknux sends it: an ordinary message carrying the question's id.
commands.push({ id: 'q1', action: 'message', arguments: { chat_id: '42', question_id: '77', text: 'Answer to your question "Which database?" (question_id 77): "SQLite"' } })
await until(() => messages().some((n) => n.params?.meta?.question_id === '77'))
const answerEvent = messages().find((n) => n.params?.meta?.question_id === '77')
check('the answer reaches Claude as a channel event naming the question', answerEvent?.params?.meta?.chat_id === '42' && String(answerEvent?.params?.content).includes('"SQLite"'), JSON.stringify(answerEvent?.params))

// A session started again: Orknux says how much of the chat came before, the first message from it says so, and history reads it.
check('the instructions tell Claude the history is in Orknux and how to read it', (client.getInstructions() ?? '').includes('history tool'))
const beforeUnseen = messages().length
commands.push({ id: 'h1', action: 'message', arguments: { chat_id: '43', chat_title: 'Foundry', text: 'proceed with the foundry', earlier: '12' } })
await until(() => messages().length === beforeUnseen + 1)
const unseen = messages()[beforeUnseen]
check('the first message from a chat this process has not seen says it has earlier messages, and how to read them', String(unseen?.params?.content).startsWith('proceed with the foundry\n\n') && String(unseen?.params?.content).includes('12 earlier messages') && String(unseen?.params?.content).includes('call the history tool with chat_id "43"'), JSON.stringify(unseen?.params))
check('the count is said in words, not passed on as an attribute', unseen?.params?.meta?.earlier === undefined && unseen?.params?.meta?.chat_id === '43', JSON.stringify(unseen?.params?.meta))
commands.push({ id: 'h2', action: 'message', arguments: { chat_id: '43', text: 'and then?', earlier: '14' } })
await until(() => messages().length === beforeUnseen + 2)
check('the next message from that chat does not say it again', messages()[beforeUnseen + 1]?.params?.content === 'and then?', JSON.stringify(messages()[beforeUnseen + 1]?.params))
commands.push({ id: 'h3', action: 'message', arguments: { chat_id: '42', text: 'more', earlier: '9' } })
await until(() => messages().length === beforeUnseen + 3)
check('nor does a chat this process has delivered from already', messages()[beforeUnseen + 2]?.params?.content === 'more', JSON.stringify(messages()[beforeUnseen + 2]?.params))
commands.push({ id: 'h4', action: 'message', arguments: { chat_id: '44', text: 'a new chat' } })
await until(() => messages().length === beforeUnseen + 4)
check('and a chat Orknux gives no count for - a new one, or an older Orknux - arrives as it always did', messages()[beforeUnseen + 3]?.params?.content === 'a new chat', JSON.stringify(messages()[beforeUnseen + 3]?.params))

const read = await client.callTool({ name: 'history', arguments: { chat_id: '42', limit: 2 } })
const readText = String((read.content as any)?.[0]?.text ?? '')
check('history reads the newest page of the chat as a transcript, oldest first, with the names the chat shows', !read.isError &&
  readText.includes('Chat 42, messages 2-3 of 3, oldest first') &&
  readText.includes('Claude Code (2026-12-19 18:03): The plan: three steps.\n\nYou (2026-12-19 18:05): and this drawing\n(attached: mould.png)') &&
  !readText.includes('plan the foundry'), readText)
check('it says there is more, and how to read it', readText.includes('before=1'), readText)
check('it asks Orknux for the chat with the limit, signed as the plugin', historyAsked.at(-1) === '?limit=2', historyAsked.join())
const back = await client.callTool({ name: 'history', arguments: { chat_id: '42', before: 1 } })
const backText = String((back.content as any)?.[0]?.text ?? '')
check('and before pages back to the start', !back.isError && backText.includes('You (2026-12-19 18:02): plan the foundry') && !backText.includes('Earlier messages exist'), backText)
const older = await client.callTool({ name: 'history', arguments: { chat_id: '99' } })
check('an Orknux without the door, or a chat not the person\'s, is said in words', !!older.isError && JSON.stringify(older.content).includes('cannot be read from this Orknux'), JSON.stringify(older.content))

const refused = await client.callTool({ name: 'reply', arguments: { chat_id: 'nope', text: 'x' } })
check('a chat that is not the person\'s is said to Claude as not sent', !!refused.isError, JSON.stringify(refused.content))

await client.notification({
  method: 'notifications/claude/channel/permission_request',
  params: { request_id: 'abcde', tool_name: 'Bash', description: 'List files', input_preview: '{"command":"ls"}' },
} as any)
await until(() => posted.some((p) => p.path === '/api/claude/permissions'))
const asked = posted.find((p) => p.path === '/api/claude/permissions')
check('an approval Claude Code wants is shown in Orknux', asked?.body?.request_id === 'abcde' && asked?.body?.tool_name === 'Bash', JSON.stringify(asked?.body))

commands.push({ id: '2', action: 'permission', arguments: { request_id: 'ABCDE', behavior: 'allow' } })
await until(() => notifications.some((n) => n.method === 'notifications/claude/channel/permission'))
const verdict = notifications.find((n) => n.method === 'notifications/claude/channel/permission')
check('the answer from Orknux goes back to Claude Code as a verdict', verdict?.params?.request_id === 'abcde' && verdict?.params?.behavior === 'allow', JSON.stringify(verdict))
check('and never as a message to Claude', notifications.filter((n) => n.method === 'notifications/claude/channel' && !isCheck(n)).length === 13)

// A pairing link pasted into the session: the running channel moves to it, with no restart.
const BASE = `http://127.0.0.1:${stub.port}`
const bad = await client.callTool({ name: 'orknux_connect', arguments: { link: `${BASE}/pair/ZZZ-ZZZ` } })
check('a pairing link with a code Orknux refuses is said to Claude in words', !!bad.isError && JSON.stringify(bad.content).includes('not valid'), JSON.stringify(bad.content))
const switched = await client.callTool({ name: 'orknux_connect', arguments: { link: `${BASE}/pair/u7n-hqe` } })
check('a pairing link connects at once, and says as whom', !switched.isError && JSON.stringify(switched.content).includes('as bob'), JSON.stringify(switched.content))
const pollsBefore = polls.length
await until(() => polls.slice(pollsBefore).includes(`Bearer ${SECOND}`))
check('and the live poll moves to the new credential, no restart', polls.slice(pollsBefore).includes(`Bearer ${SECOND}`), polls.slice(-3).join())
await Bun.sleep(400)
const later = polls.slice(polls.length - 3)
check('and the old one stops asking', later.length > 0 && later.every((one) => one === `Bearer ${SECOND}`), later.join())
check('and the .env is the new server and credential', readFileSync(join(STATE, '.env'), 'utf8') === `ORKNUX_URL=${BASE}\nORKNUX_TOKEN=${SECOND}\n`)
const leaked = JSON.stringify(switched.content).includes(SECOND)
check('the credential is never shown to Claude', !leaked)

await client.close()

// Installed and never configured: it still starts, says it is not connected, and connects from a link.
const FRESH = mkdtempSync(join(tmpdir(), 'orknux-fresh-'))
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ORKNUX_'))) as Record<string, string>
const fresh = new Client({ name: 'claude-code-stand-in', version: '0.0.0' })
await fresh.connect(new StdioClientTransport({ command: 'bun', args: ['dist/server.js'], env: { ...env, ORKNUX_STATE_DIR: FRESH } }))
check('unconfigured, it starts and tells Claude it is not connected, and how', (fresh.getInstructions() ?? '').includes('NOT connected') && (fresh.getInstructions() ?? '').includes('orknux_connect'))
const early = await fresh.callTool({ name: 'reply', arguments: { chat_id: '1', text: 'x' } })
check('and its other tools say so rather than fail', !!early.isError && JSON.stringify(early.content).includes('Not connected'), JSON.stringify(early.content))
const freshPolls = polls.length
await Bun.sleep(300)
check('and it asks Orknux nothing', polls.length === freshPolls)
const joined = await fresh.callTool({ name: 'orknux_connect', arguments: { link: `${BASE}/pair/K7P-4QX` } })
check('a pairing link connects it', !joined.isError && JSON.stringify(joined.content).includes('as alice'), JSON.stringify(joined.content))
check('and says messages come once the session answers the check', JSON.stringify(joined.content).includes("answered the channel"), JSON.stringify(joined.content))
await Bun.sleep(300)
check('a session that has not answered asks Orknux nothing, connected or not', polls.length === freshPolls)
await fresh.callTool({ name: 'orknux_heard', arguments: {} })
await until(() => polls.length > freshPolls)
check('and once it has, it starts asking for messages', polls.length > freshPolls)
await fresh.close()
stub.stop(true)
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
