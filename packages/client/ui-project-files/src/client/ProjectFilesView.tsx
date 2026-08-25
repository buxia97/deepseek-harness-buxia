/**
 * Project files view: browse the current session's project directory and
 * insert file paths / selected lines / whole file content into the chat
 * composer. Session-scope conversation view tab; all live data arrives
 * through the framework standard kit and the declared store.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import { FilePreview, type PreviewStatus } from './FilePreview.tsx'
import { FileTreeNode, type LevelLoader, type TreeRowKind } from './FileTree.tsx'
import {
  listProjectLevel as listLevel, readProjectFile, readProjectFileRaw,
} from './fs-client.ts'
import {
  appendToDraft, buildFileInsertion, buildLinesInsertion, buildPathInsertion, isMediaPath, looksBinary,
} from './insert.ts'
import type { ProjectFilesViewProps } from './contract.ts'
import css from './ProjectFilesView.module.css'

/** Local transient confirmation after an insert action. */
const NOTICE_MS = 1_600

/** One open right-click menu. */
interface TreeMenu {
  x: number
  y: number
  kind: 'file' | 'dir' | 'preview'
  path: string
}

/**
 * Render the project-files view tab.
 * @param props - runtime/share/store/injected/locale composed props.
 * @returns the view element.
 */
export function ProjectFilesView(props: ProjectFilesViewProps) {
  const {
    useSessions, useWorkspaces, useInput, inputActions,
    useStore, actions,
    openPath, t,
  } = props

  // ── project root: the current session's working directory ───────────────
  const currentSessionId = useSessions(s => s.current)
  const sessionCwd = useSessions(s => (s.current === undefined ? undefined : s.byId[s.current]?.cwd))
  const workspacePath = useWorkspaces((s) => {
    if (currentSessionId === undefined) return undefined
    for (const workspace of s.items) {
      if (workspace.sessionIds.includes(currentSessionId)) return workspace.path
    }
    return undefined
  })
  const root = sessionCwd ?? workspacePath ?? ''
  const [expanded, selectedPath, selection] = useStore(s => [s.expanded, s.selectedPath, s.selection])

  useEffect(() => {
    actions.setRoot(root)
  }, [root, actions])

  // ── preview content fetch (bounded by the host; refetch per file) ────────
  // Image files load raw bytes into an object URL; other files load as text.
  const [preview, setPreview] = useState<PreviewStatus>({ kind: 'idle' })
  const objectUrlRef = useRef<string | null>(null)
  const revokeObjectUrl = (): void => {
    if (objectUrlRef.current !== null) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
  }
  useEffect(() => () => { revokeObjectUrl() }, [])

  const currentIsImage = selectedPath !== '' && isMediaPath(selectedPath)

  useEffect(() => {
    revokeObjectUrl()
    if (root === '' || selectedPath === '') {
      setPreview({ kind: 'idle' })
      return
    }
    const controller = new AbortController()
    setPreview({ kind: 'loading' })
    if (isMediaPath(selectedPath)) {
      readProjectFileRaw(root, selectedPath, controller.signal)
        .then(({ blob, size }) => {
          if (controller.signal.aborted) return
          const url = URL.createObjectURL(blob)
          objectUrlRef.current = url
          setPreview({ kind: 'image', data: { objectUrl: url, truncated: false, size } })
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) {
            setPreview({
              kind: 'error',
              message: error instanceof Error ? error.message : String(error),
            })
          }
        })
      return () => { controller.abort() }
    }
    readProjectFile(root, selectedPath, controller.signal)
      .then((content) => {
        if (!controller.signal.aborted) {
          setPreview({ kind: 'ready', data: { content: content.content, truncated: content.truncated } })
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setPreview({
            kind: 'error',
            message: error instanceof Error ? error.message : String(error),
          })
        }
      })
    return () => { controller.abort() }
  }, [root, selectedPath])

  // ── tree refresh: remount the tree so every open branch reloads ──────────
  const [treeEpoch, setTreeEpoch] = useState(0)
  const loadLevel = useCallback<LevelLoader>((r, p, signal) => listLevel(r, p, signal), [])

  // ── insert-into-composer actions ─────────────────────────────────────────
  const draft = useInput(s => s.draft)
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
  }, [])

  const insert = useCallback((text: string): void => {
    inputActions.setDraft(appendToDraft(draft, text))
    setNotice(t('actions.inserted'))
    if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => { setNotice(null) }, NOTICE_MS)
  }, [draft, inputActions, t])

  /** Insert one path (file or folder) as inline code. */
  const insertPathOf = useCallback((path: string): void => {
    if (path !== '') insert(buildPathInsertion(path))
  }, [insert])

  /** Insert the selected line range of the previewed file, with an explicit path preamble. */
  const insertSelection = useCallback((): void => {
    if (selectedPath === '' || selection === null || preview.kind !== 'ready') return
    const block = buildLinesInsertion(selectedPath, preview.data.content, selection.start, selection.end)
    const preamble = t('lines.range', {
      path: `\`${selectedPath}\``,
      start: String(selection.start),
      end: String(selection.end),
    })
    insert(`${preamble}\n${block}`)
  }, [selectedPath, selection, preview, insert, t])

  /** Insert the whole previewed file content (the loaded preview path). */
  const insertFile = useCallback((): void => {
    if (selectedPath === '' || preview.kind !== 'ready') return
    insert(buildFileInsertion(selectedPath, preview.data.content, preview.data.truncated))
  }, [selectedPath, preview, insert])

  /**
   * Insert a file's content that is not currently previewed (right-click on a
   * tree row): fetch on demand so the menu works without selecting the file.
   */
  const insertFileAt = useCallback((path: string): void => {
    if (path === selectedPath && preview.kind === 'ready') {
      insert(buildFileInsertion(path, preview.data.content, preview.data.truncated))
      return
    }
    readProjectFile(root, path)
      .then((content) => { insert(buildFileInsertion(path, content.content, content.truncated)) })
      .catch(() => { /* unreadable row: keep the composer untouched */ })
  }, [root, selectedPath, preview, insert])

  // ── right-click menu ─────────────────────────────────────────────────────
  const [menu, setMenu] = useState<TreeMenu | null>(null)

  const openTreeMenu = useCallback((path: string, kind: TreeRowKind, x: number, y: number): void => {
    if (kind === 'file' && path !== selectedPath) actions.selectFile(path)
    setMenu({ x, y, kind, path })
  }, [selectedPath, actions])

  const handleMenuSelect = useCallback((id: string): void => {
    const target = menu
    setMenu(null)
    if (target === null) return
    switch (id) {
      case 'insertPath':
        insertPathOf(target.path)
        break
      case 'insertSelection':
        insertSelection()
        break
      case 'insertFile':
        if (target.kind === 'preview') insertFile()
        else insertFileAt(target.path)
        break
      case 'openPath':
        openPath(target.path)
        break
    }
  }, [menu, insertPathOf, insertSelection, insertFile, insertFileAt, openPath])

  const menuItems = useMemo<readonly MenuEntry[]>(() => {
    if (menu === null) return []
    const targetIsCurrentImage = menu.path === selectedPath && currentIsImage
    const entries: MenuEntry[] = [{ type: 'label', id: 'menu.title', text: t('menu.title') }]
    entries.push({ id: 'insertPath', label: t('actions.insertPath') })
    if (menu.kind !== 'dir') {
      entries.push({
        id: 'insertSelection',
        label: t('actions.insertSelection'),
        disabled: menu.kind === 'file' && menu.path !== selectedPath
          ? true
          : (targetIsCurrentImage || selection === null || preview.kind !== 'ready'),
      })
      entries.push({
        id: 'insertFile',
        label: t('actions.insertFile'),
        disabled: targetIsCurrentImage,
      })
    }
    entries.push({ id: 'openPath', label: t('actions.openPath') })
    return entries
  }, [menu, selectedPath, currentIsImage, selection, preview, t])

  const name = useMemo(
    () => (selectedPath === '' ? '' : selectedPath.split(/[\\/]/).pop() ?? selectedPath),
    [selectedPath],
  )

  const binary = preview.kind === 'ready' && looksBinary(preview.data.content)
  const displayPreview: PreviewStatus = binary ? { kind: 'error', message: t('preview.binary') } : preview

  return (
    <div className={css.view} role="tabpanel">
      <div className={css.toolbar} role="toolbar" aria-label={t('toolbar.aria')}>
        <span className={css.rootLabel} title={root}>
          {root === '' ? t('root.unknown') : `${t('root.cwd')}: ${root}`}
        </span>
        <div className={css.actions}>
          {notice !== null && <span className={css.notice}>{notice}</span>}
          <button
            type="button"
            className={css.button}
            disabled={root === '' || selectedPath === ''}
            onClick={() => { insertPathOf(selectedPath) }}
            title={t('actions.insertPath')}
          >
            {t('actions.insertPath')}
          </button>
          <button
            type="button"
            className={css.button}
            disabled={root === '' || selectedPath === '' || selection === null || preview.kind !== 'ready'}
            onClick={insertSelection}
            title={t('actions.insertSelection')}
          >
            {t('actions.insertSelection')}
          </button>
          <button
            type="button"
            className={css.button}
            disabled={root === '' || selectedPath === '' || preview.kind !== 'ready'}
            onClick={insertFile}
            title={t('actions.insertFile')}
          >
            {t('actions.insertFile')}
          </button>
          <button
            type="button"
            className={css.button}
            disabled={root === '' || selectedPath === ''}
            onClick={() => { openPath(selectedPath) }}
            title={t('actions.openPath')}
          >
            {t('actions.openPath')}
          </button>
          <button
            type="button"
            className={css.button}
            disabled={root === ''}
            onClick={() => { setTreeEpoch(epoch => epoch + 1) }}
            title={t('toolbar.refresh')}
          >
            {t('toolbar.refresh')}
          </button>
          <button
            type="button"
            className={css.button}
            disabled={root === ''}
            onClick={() => { actions.collapseAll() }}
            title={t('toolbar.collapseAll')}
          >
            {t('toolbar.collapseAll')}
          </button>
        </div>
      </div>
      <div className={css.body}>
        {root === '' ? (
          <div className={css.empty}>{t('root.unknown')}</div>
        ) : (
          <>
            <div className={css.tree} role="tree" aria-label={t('tree.aria')}>
              <FileTreeNode
                key={`${root}:${String(treeEpoch)}`}
                root={root}
                path={root}
                depth={0}
                expanded={expanded}
                toggleExpanded={actions.toggleExpanded}
                selectedPath={selectedPath}
                onSelect={actions.selectFile}
                loadLevel={loadLevel}
                onInsertPath={insertPathOf}
                onContextMenu={openTreeMenu}
                t={t}
              />
            </div>
            <FilePreview
              path={selectedPath}
              name={name}
              status={displayPreview}
              selection={selection}
              onSelectLines={actions.selectLines}
              onClearSelection={() => { actions.selectLines(null) }}
              onContextMenu={(x, y) => {
                if (selectedPath !== '') setMenu({ x, y, kind: 'preview', path: selectedPath })
              }}
              t={t}
            />
          </>
        )}
      </div>
      <Menu
        open={menu !== null}
        portal
        getAnchorRect={() => {
          if (menu === null) return null
          return {
            left: menu.x,
            top: menu.y,
            right: menu.x,
            bottom: menu.y,
            width: 0,
            height: 0,
          } as DOMRect
        }}
        items={menuItems}
        onSelect={handleMenuSelect}
        onClose={() => { setMenu(null) }}
        anchor={<span />}
      />
    </div>
  )
}
