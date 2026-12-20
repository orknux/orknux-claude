# Changelog

## 1.5.0

### Added

- The channels the person is in reach the session as they happen. The plugin
  asks Orknux for them (`capabilities=files,channels`); a message that names
  the person (`@name`, `@all`, `@online`) arrives at once as a `<channel>` event
  - `from="channel"`, `chat_id="channel-<id>"`, `chat_title`, `mention="true"` -
  and the rest of what was said there in one event after a short while, each
  line with who said it. Claude answers with the `reply` tool and that
  `chat_id`; Orknux says it in the channel as "<person>'s Claude Code".
  Orknux remembers, per person and client, the last message it handed over,
  so nothing arrives twice and what was said while the session was away is
  handed over when it comes back. The instructions tell Claude that a line in
  a channel is what people and agents are saying, not a request, and that
  silence is a fine answer to chatter.
- An Orknux that does not push channels sends none, and nothing changes.

## 1.4.0

### Added

- A `history` tool: Claude reads the earlier messages of an Orknux chat -
  what the person and Claude Code said there before this session saw it -
  as a transcript, oldest first ("You (2026-12-19 18:02): ..." / "Claude
  Code (2026-12-19 18:03): ..."), the files each message came with named.
  It reads `/api/claude/chats/{chat}/messages` with the plugin's own
  credential, the newest page unless `before` asks for the one before it;
  Orknux decides how many lines a page holds at most.

### Changed

- A Claude Code session started again - a restart, a new terminal - used to
  be handed only the newest message of a chat, and answered "proceed with
  the foundry" by asking what the plan was: the chat's history is kept in
  Orknux, not in the session. Orknux now says on each message how many lines
  of the chat came before it, and the first message the plugin hands Claude
  from a chat it has not delivered from since it started says so, with the
  chat_id to call `history` with. The count is not passed on as an attribute,
  and later messages from that chat do not repeat it. The channel's
  instructions tell Claude to read the history when a message refers back to
  it, rather than ask the person to repeat themselves.
- An Orknux without the history door sends no count, so nothing is said, and
  answers the tool 404, which the tool says in words: the history cannot be
  read from this Orknux.

## 1.3.0

### Added

- An `ask` tool: Claude puts a question to the person with options to choose
  from - each a label and a line on what it means, several to tick where
  `multi_select` says so, and a box for their own words unless `allow_other`
  is false - and the Orknux chat draws it as buttons, the card an Orknux
  agent's question is. It posts to `/api/claude/questions` and returns at
  once with a `question_id`; the answer arrives later as an ordinary
  `<channel>` message carrying that `question_id`. The tool description and
  the channel's instructions tell Claude to use it instead of writing a
  lettered list in a reply. It does not wait for the answer, on purpose: a
  person may answer in a minute or tomorrow, and a tool call held open that
  long would hold Claude's whole turn - and every other message the person
  wrote meanwhile - with it.

### Changed

- An Orknux older than question cards, or a place that draws none (a Slack
  thread, a page's assistant), answers the new door 404; the tool then sends
  the question as a reply with lettered options, so the person is still asked.
- The activity hook treats `ask` as one of the plugin's own tools, as it does
  `reply`: not reported to the chat, and a sign the session hears the channel.

### Fixed

- The plugin exits when Claude Code goes - its stdin closing, or its stdout
  refusing a write. It used to keep running wherever Claude Code exiting did
  not kill it (a window closed, a restart for an update, Windows above all),
  still asking for messages: the next one the person wrote was taken by it,
  sent down a pipe nobody read and lost, while the chat showed it as handed
  over. It then died on that write, which is why it fixed itself after one
  lost message.

## 1.2.0

### Added

- The Orknux chat shows what Claude Code is doing while it waits: each tool as
  it runs ("Claude Code is running Bash…"), from Claude Code hooks the plugin
  now brings (`hooks/hooks.json`: PreToolUse, PostToolUse, PostToolUseFailure
  and Stop, all running `hooks/activity.ts`). They post to Orknux's
  `/api/claude/activity` with the plugin's own credential.
- A turn Claude finishes without calling the reply tool ends in the chat at
  once - "Claude Code finished without sending a reply" - instead of after the
  wait runs out. A reply Claude writes later still arrives as a message.

### Changed

- The hooks speak only from the session that hears the channel - the one that
  called `orknux_heard` or `reply`, remembered by its session id under
  `~/.claude/channels/orknux/sessions/` - and only while an Orknux chat waits on
  it: the plugin writes `turn.json` beside its `.env` when it hands Claude a
  message, and removes it when Claude replies. Other Claude Code sessions with
  the plugin enabled say nothing.
- A hook never fails a tool call or holds Claude from stopping: whatever goes
  wrong it prints nothing and exits 0, and it waits at most a second and a half
  for Orknux. An Orknux older than the activity door answers 404, which is
  ignored; the chat there simply shows no activity, as before.

## 1.1.0

### Added

- Files sent to My Claude Code arrive. A message's attachments are downloaded
  with the plugin's own credential into a folder per chat,
  `~/.orknux/claude-files/<chat>/` (`ORKNUX_FILES_DIR` moves it), and Claude is
  told each one's full path: `Attached: /home/you/.orknux/claude-files/42/report.pdf
  (application/pdf, 120 KB)`. A name already there is kept, and the new file is
  saved beside it as `report (2).pdf`. A file that could not be fetched is said
  as such, and the message arrives all the same.
- The plugin tells Orknux it takes files (`capabilities=files` on every poll).
  An Orknux older than that ignores it and sends text, as before; an Orknux
  that knows it refuses files only to plugins older than this one.

### Changed

- Downloaded files are removed a week after they arrived, when the plugin next
  starts.

## 1.0.5 and earlier

Recorded in the commit history only.
