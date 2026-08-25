// @vitest-environment jsdom
/**
 * Project-files view behavior over a real store and stubbed framework hooks:
 * tree loads and expands, a file previews with line numbers, line selection
 * drives the insert actions, and every insert lands in the composer draft
 * through inputActions.setDraft.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-web-react'
import type { ProjectFilesViewProps } from '../src/client/contract.ts'
import { zh as projectFilesZh } from '../src/client/locales.ts'
import { ProjectFilesView } from '../src/client/ProjectFilesView.tsx'
import { createProjectFilesStore } from '../src/client/stores.ts'

const CWD = 'C:/proj'
const FILE = `${CWD}/a.ts`

type ProjectFilesStore = ReturnType<ReturnType<typeof createProjectFilesStore>['create']>

const t: ProjectFilesViewProps['t'] =
  (key, params) => {
    const template = (projectFilesZh as Record<string, string>)[key] ?? key
    if (params === undefined) return template
    return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
  }

function stubFetch(): ReturnType<typeof vi.fn> {
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/project-files/list')) {
      return new Response(JSON.stringify({
        path: CWD,
        root: CWD,
        truncated: false,
        entries: [
          { name: 'src', path: `${CWD}/src`, kind: 'dir', hidden: false },
          { name: 'a.ts', path: FILE, kind: 'file', size: 17, hidden: false },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (url.includes('/project-files/read')) {
      return new Response(JSON.stringify({
        path: FILE,
        content: 'line1\nline2\nline3',
        truncated: false,
        size: 17,
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response('not found', { status: 404 })
  })
  globalThis.fetch = mock as typeof fetch
  return mock
}

const sessionState = {
  current: 's1',
  byId: { s1: { cwd: CWD } },
}

const workspaceState = {
  items: [{ workspaceId: 'w1', path: CWD, sessionIds: ['s1'] }],
}

interface Harness {
  store: ProjectFilesStore
  setDraft: ReturnType<typeof vi.fn>
  openPath: ReturnType<typeof vi.fn>
}

function renderView(): Harness {
  const store = createProjectFilesStore().create()
  const setDraft = vi.fn()
  const openPath = vi.fn()
  const props = {
    useSessions: (selector: (state: typeof sessionState) => unknown) => selector(sessionState),
    useWorkspaces: (selector: (state: typeof workspaceState) => unknown) => selector(workspaceState),
    useInput: (selector: (state: { draft: string }) => unknown) => selector({ draft: '' }),
    inputActions: {
      setDraft,
      addImages: vi.fn(),
      removeImage: vi.fn(),
      pruneImages: vi.fn(),
      submit: vi.fn(),
    },
    useStore: bindSnapshotSelector(store),
    actions: store.actions,
    openPath,
    t,
  } as unknown as ProjectFilesViewProps
  render(<ProjectFilesView {...props} />)
  return { store, setDraft, openPath }
}

beforeEach(() => {
  stubFetch()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ProjectFilesView', () => {
  it('loads the tree, previews a file, and inserts its path into the draft', async () => {
    const { setDraft } = renderView()
    const fileButton = await screen.findByRole('button', { name: 'a.ts' })
    await waitFor(() => expect(fileButton).toBeTruthy())
    fireEvent.click(fileButton)
    await screen.findByText('line2')
    fireEvent.click(screen.getByRole('button', { name: '插入路径' }))
    expect(setDraft).toHaveBeenCalledWith('`C:/proj/a.ts`\n')
  })

  it('inserts a single selected line with an explicit path preamble', async () => {
    const { setDraft } = renderView()
    const fileButton = await screen.findByRole('button', { name: 'a.ts' })
    fireEvent.click(fileButton)
    await screen.findByText('line2')
    // The whole line row is the click target (not just the number gutter).
    fireEvent.click(screen.getByText('line2'))
    fireEvent.click(screen.getByRole('button', { name: '插入选中行' }))
    expect(setDraft).toHaveBeenCalledWith(
      '`C:/proj/a.ts`（第 2-2 行）\n```typescript\n// C:/proj/a.ts (2-2)\nline2\n```\n',
    )
  })

  it('extends the selection with shift-click and inserts the range', async () => {
    const { setDraft } = renderView()
    const fileButton = await screen.findByRole('button', { name: 'a.ts' })
    fireEvent.click(fileButton)
    await screen.findByText('line2')
    fireEvent.click(screen.getByText('line1'))
    fireEvent.click(screen.getByText('line3'), { shiftKey: true })
    fireEvent.click(screen.getByRole('button', { name: '插入选中行' }))
    expect(setDraft).toHaveBeenCalledWith(
      '`C:/proj/a.ts`（第 1-3 行）\n```typescript\n// C:/proj/a.ts (1-3)\nline1\nline2\nline3\n```\n',
    )
  })

  it('shows the selected range and clears it', async () => {
    const { store } = renderView()
    const fileButton = await screen.findByRole('button', { name: 'a.ts' })
    fireEvent.click(fileButton)
    await screen.findByText('line2')
    fireEvent.click(screen.getByText('line2'))
    await screen.findByText('已选第 2-2 行')
    fireEvent.click(screen.getByRole('button', { name: '清除选择' }))
    expect(store.getSnapshot().selection).toBeNull()
  })

  it('enables the insert-selection button only after a line is selected', async () => {
    renderView()
    const fileButton = await screen.findByRole('button', { name: 'a.ts' })
    fireEvent.click(fileButton)
    await screen.findByText('line2')
    const button = screen.getByRole('button', { name: '插入选中行' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(screen.getByText('line2'))
    expect(button.disabled).toBe(false)
  })

  it('inserts the whole file content as a fenced block', async () => {
    const { setDraft } = renderView()
    const fileButton = await screen.findByRole('button', { name: 'a.ts' })
    fireEvent.click(fileButton)
    await screen.findByText('line2')
    fireEvent.click(screen.getByRole('button', { name: '插入文件内容' }))
    expect(setDraft).toHaveBeenCalledWith(
      '```typescript\n// C:/proj/a.ts\nline1\nline2\nline3\n```\n',
    )
  })

  it('opens the selected file through the injected openPath', async () => {
    const { openPath } = renderView()
    const fileButton = await screen.findByRole('button', { name: 'a.ts' })
    fireEvent.click(fileButton)
    await screen.findByText('line2')
    fireEvent.click(screen.getByRole('button', { name: '在系统中打开' }))
    expect(openPath).toHaveBeenCalledWith('C:/proj/a.ts')
  })

  it('keeps tree expansion and selection in the store', async () => {
    const { store, setDraft } = renderView()
    const fileButton = await screen.findByRole('button', { name: 'a.ts' })
    fireEvent.click(fileButton)
    await screen.findByText('line2')
    expect(store.getSnapshot().selectedPath).toBe(FILE)
    expect(store.getSnapshot().expanded[CWD]).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '插入路径' }))
    expect(setDraft).toHaveBeenCalled()
  })

  it('inserts a file path through the row quick-insert button', async () => {
    const { setDraft } = renderView()
    const quick = await screen.findByRole('button', { name: '插入路径 a.ts' })
    fireEvent.click(quick)
    expect(setDraft).toHaveBeenCalledWith('`C:/proj/a.ts`\n')
  })

  it('inserts a folder path through its quick-insert button', async () => {
    const { setDraft } = renderView()
    const quick = await screen.findByRole('button', { name: '插入路径 C:/proj/src' })
    fireEvent.click(quick)
    expect(setDraft).toHaveBeenCalledWith('`C:/proj/src`\n')
  })

  it('opens a right-click menu on a file row and inserts its path', async () => {
    const { setDraft } = renderView()
    const fileButton = await screen.findByRole('button', { name: 'a.ts' })
    const row = fileButton.closest('[role="treeitem"]') as HTMLElement
    fireEvent.contextMenu(row)
    const item = await screen.findByRole('menuitem', { name: '插入路径' })
    fireEvent.click(item)
    expect(setDraft).toHaveBeenCalledWith('`C:/proj/a.ts`\n')
  })

  it('right-click on a folder offers path insert but no content actions', async () => {
    const { setDraft } = renderView()
    const dirButton = await screen.findByRole('button', { name: 'src' })
    // The dir row (with the context handler) is the label button's parent.
    const row = dirButton.parentElement as HTMLElement
    fireEvent.contextMenu(row)
    await screen.findByRole('menuitem', { name: '插入路径' })
    expect(screen.queryByRole('menuitem', { name: '插入文件内容' })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: '插入路径' }))
    expect(setDraft).toHaveBeenCalledWith('`C:/proj/src`\n')
  })

  it('inserts selected lines from the preview right-click menu', async () => {
    const { setDraft } = renderView()
    const fileButton = await screen.findByRole('button', { name: 'a.ts' })
    fireEvent.click(fileButton)
    await screen.findByText('line2')
    fireEvent.click(screen.getByText('line2'))
    const preview = screen.getByRole('region', { name: '文件预览' })
    fireEvent.contextMenu(preview)
    const item = await screen.findByRole('menuitem', { name: '插入选中行' })
    fireEvent.click(item)
    expect(setDraft).toHaveBeenCalledWith(
      '`C:/proj/a.ts`（第 2-2 行）\n```typescript\n// C:/proj/a.ts (2-2)\nline2\n```\n',
    )
  })
})
