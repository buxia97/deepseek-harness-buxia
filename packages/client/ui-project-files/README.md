# @deepseek-ai/dsh-client-ui-project-files

English | [中文](README.zh.md)

Project file explorer for the Web GUI: a「项目文件」conversation view tab that browses the current session's project directory and hands file material to the chat composer.

After a Workspace is selected (a session for that project exists), the tab shows the project's directory tree rooted at the session's working directory. Directories expand lazily (one level per request); clicking a file opens a line-numbered preview. Three insert actions append markdown to the composer draft through the session's input machine:

- **插入路径** — the file's absolute path as inline code.
- **插入选中行** — click a line number to select a single line, shift-click to extend a range; inserts a fenced code block with a `path (start-end)` header comment and the picked lines.
- **插入文件内容** — the whole previewed text as a fenced code block (bounded by the host read cap, with a truncation note).

「在系统中打开」hands the path to the host OS default application through `ctx.workspaces.openPath`.

## Architecture

The package is dual-face. The node half (`src/index.ts`) registers the read-only `/project-files` webserver prefix (the `list` and `read` GET endpoints). Every request passes a browser-trust fence mirroring the /api carrier's (loopback / trusted-authority Host, same-origin checks), and every filesystem operation is confined to an explicitly named project root via realpath containment (`src/host/files.ts`): a symlink escaping the root is rejected even when its textual path looks contained. Directory levels are capped (default 5 000 rows) and file reads are byte-bounded (default 256 KiB, ceiling 2 MiB), cut on a UTF-8 character boundary.

The browser half (`src/client/`) is a pure-consumer conversation view registration: no service, no events — all live data arrives through the framework standard kit (`useSessions`/`useWorkspaces` for the project root, `useInput`/`inputActions` for composer writes) and the declared per-session viewing store (selection, expansion, line range survive view-ring tab switches).

## Model Experience

None, as the file surface reads the project directory and writes composer drafts in the browser; nothing here reaches a model request.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- Previews are plain text with line numbers — no syntax highlighting, and binary files show a notice instead of content.
- The tree shows every directory including hidden ones (`.git`, `node_modules` …) with no ignore rules; very large repositories rely on the per-level row cap.
- Insertions are plain markdown text; a future `@file` reference-chip pipeline could replace them.
