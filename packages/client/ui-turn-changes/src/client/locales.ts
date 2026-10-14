/** `turnChanges` namespace dictionaries (view tab + dock strings). */

/** Dictionary namespace owned by this plugin. */
export const NS = 'turnChanges'

/** The turn-changes dictionary key set (the source of truth for both locales). */
export type TurnChangesKey =
  | 'view.changes'
  | 'toolbar.refresh'
  | 'dock.aria'
  | 'dock.none'
  | 'dock.title'
  | 'view.empty'
  | 'view.loadFailed'
  | 'view.unknownSession'
  | 'turn.noFiles'
  | 'turn.mode'
  | 'status.M'
  | 'status.A'
  | 'status.D'
  | 'status.R'
  | 'status.??'
  | 'truncated'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The turn-changes view tab and dock strings. */
    'turnChanges': TurnChangesKey
  }
}

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh: Record<TurnChangesKey, string> = {
  'view.changes': '本次改动',
  'toolbar.refresh': '刷新',
  'dock.aria': '本次改动提示',
  'dock.none': '本任务未改动任何文件',
  'dock.title': '本次任务改动的文件',
  'view.empty': '还没有已完成的 AI 任务',
  'view.loadFailed': '改动记录加载失败',
  'view.unknownSession': '无法读取本会话的改动记录',
  'turn.noFiles': '（本任务未改动文件）',
  'turn.mode': '检测方式：{mode}',
  'status.M': '修改',
  'status.A': '新增',
  'status.D': '删除',
  'status.R': '重命名',
  'status.??': '未跟踪',
  'truncated': '（目录较大，可能未完全捕获）',
}

/** English dictionary. */
export const en: Record<TurnChangesKey, string> = {
  'view.changes': 'Turn Changes',
  'toolbar.refresh': 'Refresh',
  'dock.aria': 'Turn changes readout',
  'dock.none': 'No files were changed in this task',
  'dock.title': 'Files changed by this task',
  'view.empty': 'No completed AI tasks yet',
  'view.loadFailed': 'Failed to load change records',
  'view.unknownSession': 'Cannot read change records for this session',
  'turn.noFiles': '(no files changed in this task)',
  'turn.mode': 'Detection: {mode}',
  'status.M': 'modified',
  'status.A': 'added',
  'status.D': 'deleted',
  'status.R': 'renamed',
  'status.??': 'untracked',
  'truncated': '(large directory — may be incomplete)',
}
