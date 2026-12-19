# Changelog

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
