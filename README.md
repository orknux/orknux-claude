# Orknux channel for Claude Code

Talk to your Claude Code session from Orknux. Pick **My Claude Code**:

- in a chat's agent picker - what you write arrives in this session, and
  Claude's answers come back into the chat;
- in the assistant of a document, diagram, wireframe or sheet - Claude Code
  changes the item itself through the workspace's Orknux tools, and the page
  reloads it;
- in Quick Chat (Ask AI), under *Answered by*.

Tool approvals Claude Code asks for are shown where you asked, and answered
there.

Offered on every Orknux server, in the browser and in the desktop app. Nobody
else on that server sees or reaches your Claude Code: each message goes only to
the Claude Code of the person whose chat it is.

## What stays where

Orknux carries text and nothing else. This Claude Code session does every model
call, signed in however you signed it in, and Orknux never sees, stores or uses
a Claude credential. Each chat reaches only the Claude Code of the person whose
chat it is: the plugin signs in with that person's own Orknux token.

My Claude Code is a conversation, not a model: Orknux agents, workflows,
triggers and schedules never run on it. They run on the model providers
configured in Orknux.

## Install

Requires [Bun](https://bun.sh), like Anthropic's own channel plugins. The
plugin ships as one bundled file (`dist/server.js`), so starting it installs
nothing and needs no network.

In Claude Code:

```
/plugin marketplace add orknux/orknux-claude
/plugin install orknux@orknux
```

Start Claude Code with the channel (see **Start** below). Then, in Orknux,
open **Preferences › Connected clients**, press **Connect a client**, copy the
pairing link it shows and paste it into the session:

```
connect to Orknux: https://orknux.example.com/pair/K7P-4QX
```

Claude calls the channel's `orknux_connect` tool, which trades the code for a
credential of its own and connects at once - no restart, nothing to edit. The
credential opens only the doors the Orknux clients use, and any account can
pair, one from a directory too. `/orknux:configure <link>` does the same, and a
server address with a **read and write** access token works in place of a link.

What it connected to is kept in `~/.claude/channels/orknux/.env`, readable only
by you, so the next start connects by itself.

## Start

Channels are a research preview in Claude Code, and during it only channels on
Anthropic's approved list load with `--channels`. Until this one is listed,
start Claude Code with the development flag:

```
claude --dangerously-load-development-channels plugin:orknux@orknux
```

Claude Code asks you to confirm once per start. Then open Orknux, start a chat,
and pick **My Claude Code**. The corner of Orknux shows **Claude Code
connected** while this session is running.

Only a session started this way collects your messages. Claude Code starts the
plugin in every session it is configured for, so at start the plugin sends one
channel event asking Claude to call `orknux_heard`, and collects nothing until
it does: a session without the channel never receives that event, never
answers it, and so never takes a message it would drop. The terminal of such a
session says so after half a minute. With several sessions open, messages go to
the ones that answered.

Approvals: answer `yes abcde` or `no abcde` in the chat, as the message there
says, or in this terminal; whichever comes first counts. To stop being asked
for the reply tool every time, allow `mcp__plugin_orknux_orknux__reply` (and
`mcp__plugin_orknux_orknux__ask`) in Claude Code's permissions.

## Update

In Claude Code:

```
/plugin marketplace update orknux
```

then restart Claude Code with the channel, as under **Start**. The session
starts whichever version is installed; Orknux shows the version under
**Preferences › Connected clients**.

Start it as `plugin:orknux@orknux`, not as an MCP server of its own pointing
at the plugin's files. Claude Code keeps each version in a folder named after
it (`~/.claude/plugins/cache/orknux/orknux/<version>/`), so a server added by
hand with `claude mcp add` goes on starting the version it was pointed at,
whatever the marketplace has installed since - and an old copy still polling
takes your messages first. If you set one up that way, remove it:

```
claude mcp remove <its name> -s user
```

## Channels

The Orknux channels the person is in reach the session too, as they happen. A message that names them
(`@name`, `@all`, `@online`) arrives at once, the rest of what was said there in one event after a short
while, each line with who said it - as `<channel from="channel" chat_id="channel-<id>" ...>`. Claude answers
with the `reply` tool and that `chat_id`, and it is said in the channel as "<person>'s Claude Code". The
plugin asks for them with `capabilities=files,channels`; Orknux remembers what it handed over, so nothing
arrives twice and what was said while the session was away comes when it is back.

## When Orknux says Claude Code isn't connected

- `/mcp` in the session should list **plugin:orknux:orknux**. If it does not,
  the plugin is not loaded: `/reload-plugins` says how many plugins are.
- Adding the marketplace does not install the plugin; `/plugin install
  orknux@orknux` does. Installed is not enabled either: in `/plugin` ›
  **Installed** choose `orknux` and enable it, or set `"orknux@orknux": true`
  under `enabledPlugins` in `~/.claude/settings.json`. **Errors** in `/plugin`
  says why one that is enabled did not load.
- The session has to be started with the channel (see **Start**); one that was
  not never collects messages, by design.

To see which copy is running, look for `bun` processes and the `server.js`
each started from - on Windows,
`Get-CimInstance Win32_Process -Filter "name='bun.exe'" | Select-Object ProcessId, CommandLine`;
elsewhere, `ps -ef | grep server.js`.

## How it works

The plugin is an MCP server Claude Code starts over stdio. It holds a long
poll open to `GET /api/claude/next` on your Orknux - the same door the Orknux
Chrome extension and Orknux for Windows use - and pushes each message into the
session as a `<channel>` event. Claude answers with the `reply` tool, which
posts to `/api/claude/replies`. Nothing listens on your machine.

Files sent with a message come as one download link each, which works once,
for half an hour, and only with this plugin's credential. The plugin fetches
them into a folder per chat - `~/.orknux/claude-files/<chat>/`, or
`ORKNUX_FILES_DIR` - and tells Claude where each is:
`Attached: /home/you/.orknux/claude-files/42/report.pdf (application/pdf, 120 KB)`.
A file is never written over; a second `report.pdf` is saved as
`report (2).pdf`. Files are removed a week after they arrived, the next time
the plugin starts. The plugin says it takes files on every poll; an Orknux
from before that sends text only, and a newer one refuses files only to an
older plugin.

While a chat waits on the session, the chat shows what Claude Code is doing -
"Claude Code is running Bash…" - from hooks the plugin brings
(`hooks/hooks.json`, running `hooks/activity.ts` on PreToolUse, PostToolUse,
PostToolUseFailure and Stop). Each posts the tool's name and one line of what
it was asked to do to `/api/claude/activity`, with the plugin's credential;
Stop ends a wait Claude finished without replying to, rather than leaving it
to the timeout. They report only from the session that hears the channel (it
called `orknux_heard` or `reply`; remembered under
`~/.claude/channels/orknux/sessions/`) and only while a chat waits on it (the
plugin keeps `turn.json` beside its `.env` from a message to its reply), so a
session you work in without Orknux sends nothing. A hook never fails a tool
call: it prints nothing, always exits 0, and gives Orknux a second and a half
at most.

When Claude needs you to choose - which of three ways to go, a yes or a no
with a reason - it asks with the `ask` tool rather than writing "a) b) c),
answer with a letter": the question and its options go to
`/api/claude/questions`, and the chat draws them as buttons, each with a line
on what it means, boxes to tick where several may be chosen, and a box for
your own words. The tool returns at once; your click arrives in the session
later as an ordinary `<channel>` message carrying `question_id`, so a question
can wait for you as long as it needs to without holding Claude's turn open. A
question is answered once; a second click is refused. If Claude Code is not
connected when you answer, the answer is not sent and the question stays open
to answer again once it is. An Orknux from before question cards (or a place
that draws none, such as a Slack thread) answers 404, and the plugin asks in a
reply with lettered options instead.

A chat's history is kept in Orknux, not in the Claude Code session, so a
session started again - a restart, a new terminal - is handed only the newest
message. Orknux says on each message how many lines of the chat came before
it, and the first message the plugin hands Claude from each chat after it
starts says so: "This chat has 12 earlier messages in Orknux that this session
has not seen". Claude then reads them with the `history` tool, which asks
`/api/claude/chats/{chat}/messages` with the plugin's credential and answers a
transcript, oldest first, a page at a time - only your own chats with My
Claude Code, text only, with files named. An Orknux from before the history
door says nothing on a message, and the tool says the history cannot be read
from it.

It also brings two tools, `orknux_tools` and `orknux_call`, which reach the
workspace's own MCP server (`/mcp/{workspace}`) with your token, through the
official MCP client - so Claude Code can read and change what a page is about
without a second server to set up.

## Building

`server.ts` is the source; `dist/server.js` is what Claude Code starts, built
with its dependencies inside. Rebuild it after any change and commit both:

```
bun run build
```

## Checking it

```
test/run.sh
```

Runs the plugin the way Claude Code does, spawned over stdio by an MCP client,
against a stub Orknux, and checks messages, replies, approvals, verdicts and the chat history;
then runs the activity hook as Claude Code runs a hook, a command with its JSON
on stdin (`test/hook-check.ts`). The server's half is `ClaudeCodeChatsTest` in
orknux-server.
