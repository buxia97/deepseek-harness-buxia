/**
 * Chat-insertion builders: pure functions turning a file path, a line range,
 * or whole file content into the markdown the plugin appends to the composer
 * draft. Kept framework-free so the exact text is unit-testable.
 */

/** Extension → markdown fence language (a small, common map). */
const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', mjs: 'javascript', cjs: 'javascript',
  json: 'json', jsonc: 'json', yml: 'yaml', yaml: 'yaml', md: 'markdown', mdx: 'mdx',
  html: 'html', css: 'css', scss: 'scss', less: 'less', vue: 'vue', svelte: 'svelte',
  py: 'python', java: 'java', kt: 'kotlin', go: 'go', rs: 'rust', c: 'c', h: 'c',
  cpp: 'cpp', cc: 'cpp', hpp: 'cpp', cs: 'csharp', rb: 'ruby', php: 'php', swift: 'swift',
  sql: 'sql', sh: 'bash', bash: 'bash', zsh: 'bash', ps1: 'powershell', bat: 'batch',
  xml: 'xml', toml: 'toml', ini: 'ini', dockerfile: 'dockerfile', proto: 'protobuf',
  graphql: 'graphql', prisma: 'prisma', gradle: 'groovy', properties: 'properties',
}

/** Derive a markdown fence language from a path, or 'text' when unknown. */
export function languageOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? ''
  const lower = base.toLowerCase()
  if (lower === 'dockerfile') return 'dockerfile'
  const dot = lower.lastIndexOf('.')
  if (dot <= 0) return 'text'
  return LANGUAGE_BY_EXTENSION[lower.slice(dot + 1)] ?? 'text'
}

/** The path insertion: inline code so the composer shows it as a literal path. */
export function buildPathInsertion(path: string): string {
  return `\`${path}\``
}

/** Markdown comment prefix matching the fence language ('' when unknown). */
function commentPrefix(language: string): string {
  switch (language) {
    case 'html': case 'xml': return '<!--'
    case 'css': case 'scss': case 'less': return '/*'
    case 'yaml': case 'toml': case 'ini': case 'properties': return '#'
    default: return '//'
  }
}

/** A single-line comment suffix matching the prefix. */
function commentSuffix(language: string): string {
  switch (language) {
    case 'html': case 'xml': return ' -->'
    case 'css': case 'scss': case 'less': return ' */'
    default: return ''
  }
}

function lineText(lines: readonly string[], start: number, end: number): string {
  const first = Math.max(1, start)
  const last = Math.min(lines.length, end)
  const picked: string[] = []
  for (let index = first; index <= last; index += 1) {
    // Windows files split on \n leave a trailing \r; strip it so inserted
    // lines render cleanly in the fenced block.
    const line = lines[index - 1]
    picked.push((line ?? '').replace(/\r$/, ''))
  }
  return picked.join('\n')
}

/** A markdown code block body with a language fence. */
function codeBlock(language: string, body: string): string {
  return `\`\`\`${language}\n${body}\n\`\`\``
}

/** Header comment naming the file (and the range) inside the code block. */
function fileHeader(language: string, path: string, range?: { start: number; end: number }): string {
  const label = range === undefined ? path : `${path} (${range.start}-${range.end})`
  if (language === 'text') return label
  const prefix = commentPrefix(language)
  const suffix = commentSuffix(language)
  return `${prefix} ${label}${suffix}`
}

/**
 * Build the insertion for selected lines: a fenced block with a file/range
 * header comment plus the picked lines.
 * @param path - the file's absolute path.
 * @param content - the file's full text (used only for line extraction).
 * @param start - first selected line (1-based).
 * @param end - last selected line (1-based, inclusive).
 * @returns the markdown to append.
 */
export function buildLinesInsertion(path: string, content: string, start: number, end: number): string {
  const language = languageOf(path)
  const lines = content.split('\n')
  const first = Math.max(1, start)
  const last = Math.min(lines.length, end)
  if (first > last) return buildPathInsertion(path)
  const header = fileHeader(language, path, { start: first, end: last })
  const body = lineText(lines, first, last)
  return codeBlock(language, [header, body].filter(part => part !== '').join('\n'))
}

/**
 * Build the insertion for a whole file: a fenced block with a path header
 * comment plus the file's text.
 * @param path - the file's absolute path.
 * @param content - the file's full text.
 * @param truncated - whether the host cut the content (adds a note line).
 * @returns the markdown to append.
 */
export function buildFileInsertion(path: string, content: string, truncated = false): string {
  const language = languageOf(path)
  const header = fileHeader(language, path)
  const body = truncated && content.trim() === '' ? '' : content
  return codeBlock(language, [header, body].filter(part => part !== '').join('\n'))
}

/**
 * Append one insertion to an existing draft with newline hygiene: the
 * insertion always starts on its own line and ends with exactly one newline
 * so the user can keep typing after it.
 * @param draft - the current draft text.
 * @param insertion - the text to append.
 * @returns the next draft.
 */
export function appendToDraft(draft: string, insertion: string): string {
  const base = draft.replace(/\s+$/, '')
  if (base === '') return `${insertion}\n`
  return `${base}\n\n${insertion}\n`
}

/** Whether the preview text looks binary (NUL or a high ratio of U+FFFD). */
export function looksBinary(content: string): boolean {
  if (content.includes('\u0000')) return true
  const sample = content.slice(0, 4096)
  if (sample === '') return false
  let replacement = 0
  for (const char of sample) {
    if (char === '\uFFFD') replacement += 1
  }
  return replacement / sample.length > 0.1
}

const MEDIA_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'apng', 'tif', 'tiff',
])

/** Whether a file path is an image that the preview can render inline. */
export function isMediaPath(path: string): boolean {
  const base = path.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot > 0 && MEDIA_EXTENSIONS.has(base.slice(dot + 1).toLowerCase())
}
