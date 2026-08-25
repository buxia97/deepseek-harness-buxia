/**
 * Host-side per-turn workspace change detection. A "snapshot" is a
 * fingerprint map over the working tree; diffing the snapshot taken at
 * `turn/start` against the one taken at `turn/end` yields the files the task
 * touched — regardless of which tool (write, editor, shell, git) changed
 * them, and without any git dependency: git repos use `git status --porcelain`
 * for an exact change list, everything else falls back to a bounded
 * stat-walk fingerprint.
 *
 * Pure node logic with no cordis dependency (the plugin body owns event
 * wiring and the HTTP route).
 */
import { execFile } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/** Directories never walked in filesystem mode (heavy generated trees). */
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'target',
  'coverage', '.cache', '.idea', '.vscode', '.next', '.nuxt', '.output',
  '__pycache__', 'venv', '.venv', '.turbo', '.pnpm-store', '.pnpm', '.tox',
])

/** Maximum files visited in one filesystem snapshot. */
export const FS_MAX_FILES = 30_000

/** Maximum directory depth visited in one filesystem snapshot. */
export const FS_MAX_DEPTH = 12

/** Default cap on turns of change history kept per session. */
export const DEFAULT_MAX_TURNS_PER_SESSION = 200

/** One workspace snapshot. */
export interface WorkspaceSnapshot {
  /** How the snapshot was taken. */
  mode: 'git' | 'fs'
  /** path → fingerprint (git: `status|mtime:size`; fs: `mtime:size`). */
  entries: ReadonlyMap<string, string>
  /** path → git porcelain status (git mode only; fs mode has no status). */
  status: ReadonlyMap<string, string>
  /** True when the walk hit its caps and may have missed files. */
  truncated: boolean
  /** Human-readable reason when no snapshot could be taken ('' on success). */
  error: string
}

/** One changed file of a turn. */
export interface ChangedFile {
  /** Repository-relative or cwd-relative path (forward slashes). */
  path: string
  /** 'A' added / 'M' modified / 'D' deleted, or the raw git status pair. */
  status: string
}

/** One turn's change record. */
export interface TurnChangeRecord {
  turn: number
  files: readonly ChangedFile[]
  mode: 'git' | 'fs' | 'none'
  truncated: boolean
}

/** Options for snapshotting. */
export interface SnapshotOptions {
  /** Cap on files walked in fs mode. */
  fsMaxFiles?: number
  /** Cap on directory depth in fs mode. */
  fsMaxDepth?: number
  /** Cap on one git status call, ms. */
  gitTimeoutMs?: number
}

function normalizePath(path: string): string {
  return path.split(sep).join('/')
}

function fingerprintOf(size: number, mtimeMs: number): string {
  return `${String(Math.floor(mtimeMs))}:${String(size)}`
}

/** Run one git command in `cwd`, resolving stdout text (rejects on nonzero/timeout). */
function runGit(cwd: string, args: readonly string[], timeoutMs: number): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile('git', args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    }, (error, stdout) => {
      if (error !== null) reject(error)
      else resolvePromise(stdout)
    })
  })
}

/**
 * Normalize a porcelain status pair to its meaningful code: `??` stays, a
 * single side (` M`, `A `) trims to the letter, and a two-sided pair
 * (`AM`) keeps both letters in order.
 */
function normalizeStatus(xy: string): string {
  if (xy === '??') return xy
  const trimmed = xy.trim()
  return trimmed.length === 0 ? 'M' : trimmed
}

/** The working-tree path for a porcelain path (handles renames' new side). */
function porcelainPath(line: string): { path: string; status: string } {
  const xy = line.slice(0, 2)
  let path = line.slice(3)
  if (path.startsWith('"')) path = path.slice(1, -1)
  const arrow = path.indexOf(' -> ')
  if (arrow !== -1) path = path.slice(arrow + 4)
  return { path, status: normalizeStatus(xy) }
}

/** Snapshot a git working tree via porcelain plus per-entry stat fingerprints. */
async function gitSnapshot(cwd: string, timeoutMs: number): Promise<WorkspaceSnapshot> {
  let output: string
  try {
    output = await runGit(cwd, ['status', '--porcelain', '--untracked-files=all'], timeoutMs)
  } catch (error) {
    return { mode: 'git', entries: new Map(), status: new Map(), truncated: false, error: String(error) }
  }
  const entries = new Map<string, string>()
  const status = new Map<string, string>()
  const truncated = false
  for (const rawLine of output.split('\n')) {
    const line = rawLine.replace(/\r$/, '')
    if (line === '') continue
    const { path, status: xy } = porcelainPath(line)
    const abs = resolve(cwd, path)
    let fp = xy
    try {
      const info = await stat(abs)
      fp = `${xy}|${fingerprintOf(info.size, info.mtimeMs)}`
    } catch {
      // Deleted file (or dangling rename source): keep the bare status.
    }
    entries.set(path, fp)
    status.set(path, xy)
  }
  return { mode: 'git', entries, status, truncated, error: '' }
}

/** Recursively walk one directory collecting stat fingerprints. */
async function walk(
  dir: string,
  root: string,
  depth: number,
  maxDepth: number,
  maxFiles: number,
  entries: Map<string, string>,
): Promise<boolean> {
  if (depth > maxDepth || entries.size >= maxFiles) return true
  let dirents
  try {
    dirents = await readdir(dir, { withFileTypes: true })
  } catch {
    return false // unreadable subdirectory: skip, not fatal
  }
  let truncated = false
  for (const dirent of dirents) {
    if (entries.size >= maxFiles) {
      truncated = true
      break
    }
    if (dirent.isSymbolicLink()) continue
    const abs = join(dir, dirent.name)
    if (dirent.isDirectory()) {
      if (SKIP_DIRS.has(dirent.name)) continue
      truncated = await walk(abs, root, depth + 1, maxDepth, maxFiles, entries) || truncated
      continue
    }
    if (!dirent.isFile()) continue
    try {
      const info = await stat(abs)
      entries.set(normalizePath(relative(root, abs)), fingerprintOf(info.size, info.mtimeMs))
    } catch {
      // Vanished between readdir and stat: skip.
    }
  }
  return truncated
}

/** Snapshot a non-git directory via a bounded stat walk. */
async function fsSnapshot(cwd: string, options: SnapshotOptions): Promise<WorkspaceSnapshot> {
  const entries = new Map<string, string>()
  const truncated = await walk(
    cwd,
    cwd,
    0,
    options.fsMaxDepth ?? FS_MAX_DEPTH,
    options.fsMaxFiles ?? FS_MAX_FILES,
    entries,
  )
  return { mode: 'fs', entries, status: new Map(), truncated, error: '' }
}

/**
 * Take one workspace snapshot of `cwd` (git when possible, fs walk otherwise).
 * @param cwd - absolute project directory.
 * @param options - snapshot tuning.
 * @returns the snapshot; `mode` is still 'git' with a non-empty `error` when
 * the repo check itself failed for a non-git reason, so callers can
 * distinguish "git missing" from "cannot read".
 */
export async function snapshotWorkspace(cwd: string, options: SnapshotOptions = {}): Promise<WorkspaceSnapshot> {
  if (!isAbsolute(cwd)) {
    return { mode: 'fs', entries: new Map(), status: new Map(), truncated: false, error: 'cwd is not absolute' }
  }
  const timeoutMs = options.gitTimeoutMs ?? 10_000
  let isGit = false
  try {
    isGit = (await runGit(cwd, ['rev-parse', '--is-inside-work-tree'], timeoutMs)).trim() === 'true'
  } catch {
    isGit = false
  }
  if (isGit) return gitSnapshot(cwd, timeoutMs)
  return fsSnapshot(cwd, options)
}

/**
 * Diff two snapshots into a changed-file list.
 * @param before - the turn-start snapshot.
 * @param after - the turn-end snapshot.
 * @returns changed files; a path present in both with the same fingerprint is
 * untouched, a different fingerprint is modified, and one-sided entries are
 * added/deleted. Git mode reports the end-state porcelain status when known.
 */
export function diffSnapshots(
  before: WorkspaceSnapshot,
  after: WorkspaceSnapshot,
): readonly ChangedFile[] {
  const changed: ChangedFile[] = []
  for (const [path, fp] of after.entries) {
    const beforeFp = before.entries.get(path)
    if (beforeFp === undefined) {
      changed.push({ path, status: after.status.get(path) ?? 'A' })
    } else if (beforeFp !== fp) {
      changed.push({ path, status: after.status.get(path) ?? 'M' })
    }
  }
  for (const path of before.entries.keys()) {
    if (!after.entries.has(path)) changed.push({ path, status: 'D' })
  }
  return changed
}
