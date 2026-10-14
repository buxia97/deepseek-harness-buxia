/**
 * Project-files view store: viewing state that must survive view-ring tab
 * switches (the conversation view ring unmounts inactive tabs). Selection,
 * directory expansion, and the preview line range are all per-session facts.
 */
import { defineStore } from '@deepseek-ai/dsh-client-runtime/client'
import type { LineSelection } from './contract.ts'

/**
 * The project-files viewing store factory (declared at the register call
 * site; the framework instantiates one instance per session scope).
 */
export function createProjectFilesStore() {
  return defineStore({
    init: () => ({
      /** The project root the tree is browsing. */
      root: '' as string,
      /** Absolute path of the file the preview shows, or '' when none. */
      selectedPath: '' as string,
      /** Expanded directory paths (absolute). */
      expanded: {} as Record<string, boolean>,
      /** Selected line range in the preview (1-based inclusive), or null. */
      selection: null as LineSelection | null,
    }),
    actions: {
      /** Set the browsed project root (clears the rest on a root change). */
      setRoot: (d, root: string) => {
        if (d.root === root) return
        d.root = root
        d.selectedPath = ''
        // The project root starts expanded so the tree shows its children at once.
        d.expanded = { [root]: true }
        d.selection = null
      },
      /** Toggle one directory's expansion. */
      toggleExpanded: (d, path: string) => {
        d.expanded[path] = !d.expanded[path]
      },
      /** Expand one directory. */
      expand: (d, path: string) => {
        d.expanded[path] = true
      },
      /** Collapse every expanded directory. */
      collapseAll: (d) => {
        d.expanded = {}
      },
      /** Select the file the preview shows and reset the line selection. */
      selectFile: (d, path: string) => {
        d.selectedPath = path
        d.selection = null
      },
      /** Replace the preview line selection. */
      selectLines: (d, selection: LineSelection | null) => {
        d.selection = selection
      },
    },
  })
}
