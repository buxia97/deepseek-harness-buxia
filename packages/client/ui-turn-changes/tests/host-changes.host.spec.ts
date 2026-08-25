// @vitest-environment node
/**
 * Host change-detection engine over real temporary trees: filesystem
 * fingerprint snapshots (skip-list, caps, truncation) and git porcelain
 * snapshots, plus the snapshot diff.
 */
import { execFile } from 'node:child_process'
import {
  mkdir, mkdtemp, rm, writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  diffSnapshots, snapshotWorkspace, type ChangedFile, type WorkspaceSnapshot,
} from '../src/host/changes.ts'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-turn-changes-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function git(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, windowsHide: true }, (error, stdout) => {
      if (error !== null) reject(error)
      else resolve(stdout)
    })
  })
}

/** Wait a tick so consecutive writes get distinct mtime fingerprints. */
function tick(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, 5) })
}

describe('filesystem snapshots', () => {
  it('detects added, modified, and deleted files between snapshots', async () => {
    await writeFile(join(root, 'a.txt'), 'one')
    await writeFile(join(root, 'c.txt'), 'will-be-deleted')
    const before = await snapshotWorkspace(root)
    expect(before.mode).toBe('fs')
    expect(before.error).toBe('')
    await tick()
    await writeFile(join(root, 'a.txt'), 'one-two-three')
    await writeFile(join(root, 'b.txt'), 'new')
    await rm(join(root, 'c.txt'))
    const after = await snapshotWorkspace(root)
    const changed = diffSnapshots(before, after)
    const byPath = new Map(changed.map(file => [file.path, file.status]))
    expect(byPath.get('a.txt')).toBe('M')
    expect(byPath.get('b.txt')).toBe('A')
    expect(byPath.get('c.txt')).toBe('D')
  })

  it('reports untouched trees as unchanged', async () => {
    await writeFile(join(root, 'a.txt'), 'x')
    const before = await snapshotWorkspace(root)
    const after = await snapshotWorkspace(root)
    expect(diffSnapshots(before, after)).toEqual([])
  })

  it('skips heavy generated directories', async () => {
    await mkdir(join(root, 'node_modules'))
    await writeFile(join(root, 'node_modules', 'inner.txt'), 'x')
    await writeFile(join(root, 'a.txt'), 'x')
    const snapshot = await snapshotWorkspace(root)
    expect(snapshot.entries.has('a.txt')).toBe(true)
    expect(snapshot.entries.has('node_modules/inner.txt')).toBe(false)
  })

  it('caps files at the requested bound and reports truncation', async () => {
    for (let index = 0; index < 5; index += 1) {
      await writeFile(join(root, `f${index}.txt`), 'x')
    }
    const snapshot = await snapshotWorkspace(root, { fsMaxFiles: 2 })
    expect(snapshot.entries.size).toBeLessThanOrEqual(2)
    expect(snapshot.truncated).toBe(true)
  })

  it('refuses a relative cwd', async () => {
    const snapshot = await snapshotWorkspace('relative/dir')
    expect(snapshot.error).toBe('cwd is not absolute')
  })
})

describe('git snapshots', () => {
  beforeEach(async () => {
    await git(root, ['init', '-q'])
    await git(root, ['config', 'user.name', 't'])
    await git(root, ['config', 'user.email', 't@t'])
  })

  it('detects tracked, untracked, deleted, and renamed files', async () => {
    await writeFile(join(root, 'tracked.txt'), 'base')
    await writeFile(join(root, 'deleted.txt'), 'x')
    await writeFile(join(root, 'rename.txt'), 'y')
    await git(root, ['add', '.'])
    await git(root, ['commit', '-qm', 'base'])
    const before = await snapshotWorkspace(root)
    expect(before.mode).toBe('git')
    expect(before.error).toBe('')
    await tick()
    await writeFile(join(root, 'tracked.txt'), 'base-with-more-text')
    await writeFile(join(root, 'new.txt'), 'untracked')
    await rm(join(root, 'deleted.txt'))
    await git(root, ['mv', 'rename.txt', 'renamed.txt'])
    const after = await snapshotWorkspace(root)
    const changed = diffSnapshots(before, after)
    const byPath = new Map(changed.map(file => [file.path, file.status]))
    expect(byPath.get('tracked.txt')).toBe('M')
    expect(byPath.get('new.txt')).toBe('??')
    expect(byPath.get('deleted.txt')).toBe('D')
    expect(byPath.get('renamed.txt')).toBe('R')
  })

  it('reports a clean repo as unchanged', async () => {
    await writeFile(join(root, 'a.txt'), 'x')
    await git(root, ['add', '.'])
    await git(root, ['commit', '-qm', 'base'])
    const before = await snapshotWorkspace(root)
    const after = await snapshotWorkspace(root)
    expect(diffSnapshots(before, after)).toEqual([])
  })
})

describe('diffSnapshots', () => {
  const snap = (entries: Record<string, string>): WorkspaceSnapshot => ({
    mode: 'fs',
    entries: new Map(Object.entries(entries)),
    status: new Map(),
    truncated: false,
    error: '',
  })

  it('falls back to A/M/D when no git status is available', () => {
    const changed: readonly ChangedFile[] = diffSnapshots(
      snap({ a: '1' }),
      snap({ a: '2', b: '1' }),
    )
    expect(changed).toEqual([
      { path: 'a', status: 'M' },
      { path: 'b', status: 'A' },
    ])
  })

  it('reports deletions from the before side', () => {
    const changed = diffSnapshots(snap({ gone: '1' }), snap({}))
    expect(changed).toEqual([{ path: 'gone', status: 'D' }])
  })
})
