# @deepseek-ai/dsh-client-ui-turn-changes

English | [中文](README.zh.md)

Per-task changed-file tracker for the Web GUI: after every AI task (turn) completes, it shows the files that task modified — the「本次改动」conversation view tab listing every completed task's changes, plus a compact readout under the composer card for the latest one.

## How changes are detected

The node half listens to the host `session/event` bus for `turn/start` / `turn/end` boundaries and snapshots the session's working directory at each. At `turn/end` the two snapshots are diffed, so the list covers **every** file the task touched — writes, edits, shell mutations, deletes, renames, untracked files — regardless of which tool changed them:

- **Git repositories** use `git status --porcelain --untracked-files=all` (plus a per-entry mtime/size fingerprint, so editing an already-dirty file is still caught).
- **Non-git directories** fall back to a bounded stat-walk fingerprint (`mtime:size`), skipping heavy generated directories (`node_modules`, `.git`, `dist`, `build`, `target`, `coverage`, `.next`, `venv`, …) and capped at 30 000 files / 12 levels — a truncated snapshot is flagged in the UI.

Records are served to the browser over the read-only `/turn-changes` webserver route, behind the same browser-trust fence as `/project-files`. The browser half refetches whenever the latest closed turn advances (or on the manual refresh button), so the dock updates right when a task finishes.

## Model Experience

None, as the tracker reads the session event bus and the working tree in the host and renders change records in the browser; nothing here reaches a model request.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- The filesystem fallback is a stat fingerprint, not a content hash: a same-size rewrite within the same millisecond can be missed (rare; git mode is exact).
- Change detection is window-based (turn start → turn end); files the user edits while the agent is idle inside the turn are attributed to that turn.
- Turn history is held in memory (capped at 200 turns per session) and lost on server restart.
