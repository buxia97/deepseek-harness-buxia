/** `projectFiles` namespace dictionaries (view tab label + toolbar strings). */

/** Dictionary namespace owned by this plugin. */
export const NS = 'projectFiles'

/** The project-files dictionary key set (the source of truth for both locales). */
export type ProjectFilesKey =
  | 'view.files'
  | 'toolbar.aria'
  | 'toolbar.refresh'
  | 'toolbar.collapseAll'
  | 'tree.aria'
  | 'tree.empty'
  | 'tree.loadFailed'
  | 'preview.aria'
  | 'preview.noSelection'
  | 'preview.selectHint'
  | 'preview.loadFailed'
  | 'preview.truncated'
  | 'preview.lineCount'
  | 'preview.binary'
  | 'preview.imageSize'
  | 'preview.imageTruncated'
  | 'actions.insertPath'
  | 'actions.insertSelection'
  | 'actions.insertFile'
  | 'actions.openPath'
  | 'actions.inserted'
  | 'menu.title'
  | 'selection.range'
  | 'selection.clear'
  | 'root.unknown'
  | 'root.cwd'
  | 'lines.range'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The project-files view tab label and toolbar strings. */
    'projectFiles': ProjectFilesKey
  }
}

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh: Record<ProjectFilesKey, string> = {
  'view.files': '项目文件',
  'toolbar.aria': '项目文件工具栏',
  'toolbar.refresh': '刷新目录',
  'toolbar.collapseAll': '收起全部',
  'tree.aria': '项目目录树',
  'tree.empty': '（空目录）',
  'tree.loadFailed': '目录加载失败',
  'preview.aria': '文件预览',
  'preview.noSelection': '在左侧选择一个文件以查看内容',
  'preview.selectHint': '点击行或 Shift+点击扩展范围，选中后即可插入',
  'preview.loadFailed': '文件读取失败',
  'preview.truncated': '（文件较大，仅显示前一部分）',
  'preview.lineCount': '{name} — {count} 行',
  'preview.binary': '（二进制文件，无法预览文本）',
  'preview.imageSize': '{size} KB',
  'preview.imageTruncated': '（图片较大，仅显示预览，未完整加载）',
  'actions.insertPath': '插入路径',
  'actions.insertSelection': '插入选中行',
  'actions.insertFile': '插入文件内容',
  'actions.openPath': '在系统中打开',
  'actions.inserted': '已插入到输入框',
  'menu.title': '添加到对话',
  'selection.range': '已选第 {start}-{end} 行',
  'selection.clear': '清除选择',
  'root.unknown': '无法确定项目目录',
  'root.cwd': '项目目录',
  'lines.range': '{path}（第 {start}-{end} 行）',
}

/** English dictionary. */
export const en: Record<ProjectFilesKey, string> = {
  'view.files': 'Project Files',
  'toolbar.aria': 'Project files toolbar',
  'toolbar.refresh': 'Refresh',
  'toolbar.collapseAll': 'Collapse all',
  'tree.aria': 'Project directory tree',
  'tree.empty': '(empty)',
  'tree.loadFailed': 'Failed to load directory',
  'preview.aria': 'File preview',
  'preview.noSelection': 'Select a file on the left to preview it',
  'preview.selectHint': 'Click a line to select it (Shift-click to extend)',
  'preview.loadFailed': 'Failed to read file',
  'preview.truncated': '(large file — showing the beginning only)',
  'preview.lineCount': '{name} — {count} lines',
  'preview.binary': '(binary file — no text preview)',
  'preview.imageSize': '{size} KB',
  'preview.imageTruncated': '(large image — preview only, not fully loaded)',
  'actions.insertPath': 'Insert path',
  'actions.insertSelection': 'Insert selected lines',
  'actions.insertFile': 'Insert file content',
  'actions.openPath': 'Open in system',
  'actions.inserted': 'Inserted into the composer',
  'menu.title': 'Add to chat',
  'selection.range': 'Selected lines {start}-{end}',
  'selection.clear': 'Clear selection',
  'root.unknown': 'Cannot determine the project directory',
  'root.cwd': 'Project directory',
  'lines.range': '{path} (lines {start}-{end})',
}
