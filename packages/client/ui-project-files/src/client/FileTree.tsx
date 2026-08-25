/** Project file tree: lazy recursive directory browser. */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { ProjectFileListing } from './contract.ts'
import type { NS } from './locales.ts'
import css from './FileTree.module.css'

/** Load one directory level (the browser fetch wrapper's shape). */
export type LevelLoader = (
  root: string,
  path: string,
  signal: AbortSignal,
) => Promise<ProjectFileListing>

/** One branch's locally loaded children. */
interface BranchState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  listing?: ProjectFileListing
}

/** Row kind for context-menu targeting. */
export type TreeRowKind = 'file' | 'dir'

/** Tree node props shared by the root and recursive branches. */
export interface FileTreeNodeProps {
  /** Project root (containment anchor for every load). */
  root: string
  /** Absolute path of this directory. */
  path: string
  /** Depth for indentation (root = 0). */
  depth: number
  /** Expansion table (store-owned). */
  expanded: Readonly<Record<string, boolean>>
  /** Toggle one directory's expansion. */
  toggleExpanded: (path: string) => void
  /** Selected file path (store-owned). */
  selectedPath: string
  /** Select a file. */
  onSelect: (path: string) => void
  /** Load one level. */
  loadLevel: LevelLoader
  /** Insert one path (file or folder) into the composer. */
  onInsertPath: (path: string) => void
  /** Open the row's right-click menu. */
  onContextMenu: (path: string, kind: TreeRowKind, x: number, y: number) => void
  /** Localized copy. */
  t: TranslateNS<typeof NS>
}

/**
 * Render one directory branch: a row plus, when expanded, its loaded
 * children. Children load lazily on first expansion (per-branch local state).
 * @param props - tree node inputs.
 * @returns the branch element.
 */
export function FileTreeNode({
  root,
  path,
  depth,
  expanded,
  toggleExpanded,
  selectedPath,
  onSelect,
  loadLevel,
  onInsertPath,
  onContextMenu,
  t,
}: FileTreeNodeProps) {
  const [state, setState] = useState<BranchState>({ status: 'idle' })
  const abortRef = useRef<AbortController | null>(null)
  const open = expanded[path] === true

  // Load this level when it first opens (and re-load when the root moves).
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    abortRef.current = controller
    setState(prev => (prev.status === 'ready' && prev.listing?.path === path ? prev : { status: 'loading' }))
    loadLevel(root, path, controller.signal)
      .then((listing) => {
        if (!controller.signal.aborted) setState({ status: 'ready', listing })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error' })
      })
    return () => {
      controller.abort()
      if (abortRef.current === controller) abortRef.current = null
    }
    // root is a stable per-session fact; path is the branch identity.
  }, [open, root, path, loadLevel])

  const rows = useMemo(() => state.listing?.entries ?? [], [state.listing])

  const rowContext = (kind: TreeRowKind, rowPath: string) => ({
    onContextMenu: (event: React.MouseEvent) => {
      event.preventDefault()
      onContextMenu(rowPath, kind, event.clientX, event.clientY)
    },
  })

  return (
    <div className={css.branch} role="treeitem" aria-expanded={open} aria-level={depth + 1}>
      <div
        className={css.row}
        style={{ paddingLeft: `${depth * 14 + 4}px` }}
        {...rowContext('dir', path)}
      >
        <button
          type="button"
          className={css.toggle}
          aria-label={open ? 'collapse' : 'expand'}
          onClick={() => { toggleExpanded(path) }}
        >
          {open ? '▾' : '▸'}
        </button>
        <button
          type="button"
          className={css.label}
          title={path}
          onClick={() => { toggleExpanded(path) }}
        >
          <span className={css.dirIcon} aria-hidden="true">📁</span>
          {path.split(/[\\/]/).pop() || path}
        </button>
        <button
          type="button"
          className={css.insert}
          title={t('actions.insertPath')}
          aria-label={`${t('actions.insertPath')} ${path}`}
          onClick={() => { onInsertPath(path) }}
        >
          +
        </button>
      </div>
      {open && (
        <div className={css.children} role="group">
          {state.status === 'loading' && <div className={css.hint}>…</div>}
          {state.status === 'error' && <div className={css.hint}>{t('tree.loadFailed')}</div>}
          {state.status === 'ready' && rows.length === 0 && <div className={css.hint}>{t('tree.empty')}</div>}
          {state.status === 'ready' && rows.map(row => (
            row.kind === 'dir'
              ? (
                <FileTreeNode
                  key={row.path}
                  root={root}
                  path={row.path}
                  depth={depth + 1}
                  expanded={expanded}
                  toggleExpanded={toggleExpanded}
                  selectedPath={selectedPath}
                  onSelect={onSelect}
                  loadLevel={loadLevel}
                  onInsertPath={onInsertPath}
                  onContextMenu={onContextMenu}
                  t={t}
                />
              )
              : (
                <div
                  key={row.path}
                  className={row.kind === 'file' && row.path === selectedPath
                    ? `${css.row} ${css.fileRow} ${css.selected}`
                    : `${css.row} ${css.fileRow}`}
                  style={{ paddingLeft: `${(depth + 1) * 14 + 4}px` }}
                  role="treeitem"
                  aria-selected={row.path === selectedPath}
                  {...rowContext('file', row.path)}
                >
                  <span className={css.fileIcon} aria-hidden="true">📄</span>
                  <button
                    type="button"
                    className={css.fileName}
                    title={row.path}
                    onClick={() => { onSelect(row.path) }}
                  >
                    {row.name}
                  </button>
                  {row.size !== undefined && (
                    <span className={css.size}>{formatBytes(row.size)}</span>
                  )}
                  <button
                    type="button"
                    className={css.insert}
                    title={t('actions.insertPath')}
                    aria-label={`${t('actions.insertPath')} ${row.name}`}
                    onClick={() => { onInsertPath(row.path) }}
                  >
                    +
                  </button>
                </div>
              )
          ))}
        </div>
      )}
    </div>
  )
}

/** Human-readable byte size. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
