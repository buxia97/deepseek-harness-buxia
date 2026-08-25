/**
 * Lightweight, dependency-free syntax highlighter for the file preview.
 *
 * It tokenizes a single line of source into colored spans. It is intentionally
 * not a full lexer: it handles the common shapes (line comments, strings,
 * numbers, keywords, punctuation/operators, HTML tags/attributes, function
 * calls) and falls back to plain text everywhere else, so previews stay fast
 * even on large files and never throw on unfamiliar syntax.
 */

/** The color families produced by the tokenizer (CSS-paired in FilePreview.module.css). */
export type HighlightKind =
  | 'plain'
  | 'comment'
  | 'string'
  | 'number'
  | 'keyword'
  | 'boolean'
  | 'function'
  | 'type'
  | 'property'
  | 'tag'
  | 'attr'
  | 'operator'
  | 'punct'

/** One colored run inside a line. */
export interface HighlightToken {
  text: string
  kind: HighlightKind
}

/** Per-language reserved-word sets (a pragmatic subset; never exhaustive). */
const KEYWORDS: Record<string, ReadonlySet<string>> = {
  c: new Set(['auto','break','case','char','const','continue','default','do','double','else','enum','extern','float','for','goto','if','inline','int','long','register','restrict','return','short','signed','sizeof','static','struct','switch','typedef','union','unsigned','void','volatile','while','null']),
  cpp: new Set(['alignas','alignof','asm','auto','bool','break','case','catch','char','class','const','constexpr','continue','decltype','default','delete','do','double','else','enum','explicit','export','extern','false','float','for','friend','goto','if','inline','int','long','mutable','namespace','new','noexcept','nullptr','operator','private','protected','public','register','return','short','signed','sizeof','static','struct','switch','template','this','throw','true','try','typedef','typeid','typename','union','unsigned','using','virtual','void','volatile','while']),
  javascript: new Set(['async','await','break','case','catch','class','const','continue','debugger','default','delete','do','else','export','extends','finally','for','function','if','import','in','instanceof','new','return','static','super','switch','this','throw','try','typeof','var','void','while','with','yield','of','let','get','set','interface','implements','private','protected','public','readonly','enum','namespace','declare','abstract','as','satisfies','is','asserts','keyof','infer']),
  typescript: new Set(['abstract','any','as','asserts','async','await','break','case','catch','class','const','continue','debugger','declare','default','delete','do','else','enum','export','extends','false','finally','for','from','function','get','if','implements','import','in','infer','instanceof','interface','is','keyof','let','module','namespace','never','new','of','override','private','protected','public','readonly','return','satisfies','set','static','super','switch','symbol','this','throw','true','try','type','typeof','undefined','unique','unknown','var','void','while','with','yield']),
  python: new Set(['False','None','True','and','as','assert','async','await','break','class','continue','def','del','elif','else','except','finally','for','from','global','if','import','in','is','lambda','nonlocal','not','or','pass','raise','return','try','while','with','yield','self']),
  java: new Set(['abstract','assert','boolean','break','byte','case','catch','char','class','const','continue','default','do','double','else','enum','extends','final','finally','float','for','goto','if','implements','import','instanceof','int','interface','long','native','new','package','private','protected','public','return','short','static','strictfp','super','switch','synchronized','this','throw','throws','transient','try','void','volatile','while','var','record','sealed','permits','yield','true','false','null']),
  go: new Set(['break','case','chan','const','continue','default','defer','else','fallthrough','for','func','go','goto','if','import','interface','map','package','range','return','select','struct','switch','type','var','true','false','nil']),
  rust: new Set(['as','async','await','break','const','continue','crate','dyn','else','enum','extern','false','fn','for','if','impl','in','let','loop','match','mod','move','mut','pub','ref','return','self','Self','static','struct','super','trait','true','type','unsafe','use','where','while']),
  ruby: new Set(['BEGIN','END','alias','and','begin','break','case','class','def','defined?','do','else','elsif','end','ensure','false','for','if','in','module','next','nil','not','or','redo','rescue','retry','return','self','super','then','true','undef','unless','until','when','while','yield']),
  php: new Set(['abstract','and','array','as','break','callable','case','catch','class','clone','const','continue','declare','default','do','echo','else','elseif','empty','enum','exit','extends','final','finally','fn','for','foreach','function','global','goto','if','implements','include','instanceof','interface','isset','list','match','namespace','new','or','print','private','protected','public','readonly','require','return','static','switch','throw','trait','true','false','null','try','use','var','while','xor','yield']),
  csharp: new Set(['abstract','as','base','bool','break','byte','case','catch','char','checked','class','const','continue','decimal','default','delegate','do','double','else','enum','event','explicit','extern','false','finally','fixed','float','for','foreach','goto','if','implicit','in','int','interface','internal','is','lock','long','namespace','new','null','object','operator','out','override','params','private','protected','public','readonly','ref','return','sbyte','sealed','short','sizeof','stackalloc','static','string','struct','switch','this','throw','true','try','typeof','uint','ulong','unchecked','unsafe','ushort','using','var','virtual','void','volatile','while']),
  sql: new Set(['select','from','where','insert','into','values','update','set','delete','create','table','alter','drop','index','view','join','left','right','inner','outer','on','as','and','or','not','null','is','in','like','between','exists','order','by','group','having','limit','offset','union','all','distinct','primary','key','foreign','references','constraint','default','unique','add','column','database','use','case','when','then','else','end','true','false']),
  kotlin: new Set(['abstract','actual','annotation','as','break','by','catch','class','companion','const','constructor','continue','crossinline','data','do','dynamic','else','enum','expect','external','false','field','final','finally','for','fun','get','if','import','in','infix','init','inline','inner','interface','internal','is','lateinit','noinline','null','object','open','operator','out','override','package','private','protected','public','reified','return','sealed','set','super','suspend','tailrec','this','throw','true','try','typealias','typeof','val','var','vararg','when','where','while']),
  swift: new Set(['associatedtype','class','deinit','enum','extension','fileprivate','func','import','init','inout','internal','let','open','operator','private','protocol','public','rethrows','static','struct','subscript','typealias','var','break','case','continue','default','defer','do','else','fallthrough','for','guard','if','in','repeat','return','switch','where','while','as','catch','false','is','nil','super','self','Self','throw','throws','true','try','async','await']),
  bash: new Set(['if','then','else','elif','fi','for','while','until','do','done','case','esac','function','in','select','local','export','return','exit','break','continue','readonly','declare','set','unset','shift']),
  dockerfile: new Set(['FROM','RUN','CMD','LABEL','MAINTAINER','EXPOSE','ENV','ADD','COPY','ENTRYPOINT','VOLUME','USER','WORKDIR','ARG','ONBUILD','STOPSIGNAL','HEALTHCHECK','SHELL']),
  yaml: new Set(['true','false','null','yes','no','on','off']),
}

/** Fence-language keyword table (language → reserved set). */
const KEYWORD_SET: Readonly<Record<string, ReadonlySet<string>>> = KEYWORDS

/** Languages whose line comments start with `#`. */
function hashComment(language: string): boolean {
  return language === 'python' || language === 'yaml' || language === 'toml'
    || language === 'ini' || language === 'properties' || language === 'bash'
    || language === 'sql'
}

function commentIntro(language: string): 'html' | 'hash' | 'slash' {
  if (language === 'html' || language === 'xml') return 'html'
  if (hashComment(language)) return 'hash'
  return 'slash'
}

/** Slice a single-line comment: html/slash-star comments keep their terminal marker when present. */
function lineCommentSlice(line: string, i: number, intro: 'html' | 'hash' | 'slash'): { text: string; next: number } {
  if (intro === 'html') {
    const end = line.indexOf('-->', i + 4)
    const sliceEnd = end === -1 ? line.length : end + 3
    return { text: line.slice(i, sliceEnd), next: sliceEnd }
  }
  if (intro === 'slash' && line.startsWith('/*', i)) {
    const end = line.indexOf('*/', i + 2)
    const sliceEnd = end === -1 ? line.length : end + 2
    return { text: line.slice(i, sliceEnd), next: sliceEnd }
  }
  return { text: line.slice(i), next: line.length }
}

function startsCommentAt(line: string, i: number, intro: 'html' | 'hash' | 'slash'): boolean {
  if (intro === 'hash') return line[i] === '#'
  if (intro === 'html') return line.startsWith('<!--', i)
  return line.startsWith('//', i) || line.startsWith('/*', i)
}

function findStringEnd(line: string, start: number, quote: string): number {
  let i = start + 1
  while (i < line.length) {
    const ch = line.charAt(i)
    if (ch === '\\') { i += 2; continue }
    if (ch === quote) return i + 1
    i += 1
  }
  return line.length
}

function isDigit(ch: string): boolean { return ch >= '0' && ch <= '9' }
function isUpperStart(word: string): boolean { return word.length > 0 && word.charAt(0) >= 'A' && word.charAt(0) <= 'Z' }
function isIdentStart(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$'
}
function isIdentPart(ch: string): boolean { return isIdentStart(ch) || (ch >= '0' && ch <= '9') }
function isOperator(ch: string): boolean { return '=+*/-%<>!&|^~?:'.includes(ch) }

/**
 * Tokenize one code line into colorable runs.
 * @param line - the raw source line.
 * @param language - the markdown fence language (from `languageOf`).
 * @returns ordered runs for the line.
 */
export function highlightLine(line: string, language: string): HighlightToken[] {
  if (language === '' || line === '') return [{ text: line, kind: 'plain' }]
  const keywords = KEYWORD_SET[language]
  const intro = commentIntro(language)
  const tokens: HighlightToken[] = []
  let buffer = ''
  const n = line.length
  const flush = (kind: HighlightKind): void => {
    if (buffer.length > 0) { tokens.push({ text: buffer, kind }); buffer = '' }
  }

  let i = 0
  while (i < n) {
    const ch = line.charAt(i)

    if (startsCommentAt(line, i, intro)) {
      flush('plain')
      const slice = lineCommentSlice(line, i, intro)
      tokens.push({ text: slice.text, kind: 'comment' })
      i = slice.next
      continue
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      flush('plain')
      const end = findStringEnd(line, i, ch)
      tokens.push({ text: line.slice(i, end), kind: 'string' })
      i = end
      continue
    }

    if (isDigit(ch) || (ch === '.' && i + 1 < n && isDigit(line.charAt(i + 1)))) {
      flush('plain')
      let j = i
      // Numbers may include decimal points and hex/underscore separators.
      while (j < n && /[0-9a-fA-F._]/.test(line.charAt(j))) j += 1
      // Keep a trailing suffix like `f`/`L`/`ul`.
      while (j < n && /[a-zA-Z]/.test(line.charAt(j))) j += 1
      tokens.push({ text: line.slice(i, j), kind: 'number' })
      i = j
      continue
    }

    if (isIdentStart(ch)) {
      flush('plain')
      let j = i
      while (j < n && isIdentPart(line.charAt(j))) j += 1
      const word = line.slice(i, j)
      let kind: HighlightKind = 'plain'
      if (keywords !== undefined && keywords.has(word)) {
        kind = 'keyword'
        if (word === 'true' || word === 'false' || word === 'yes' || word === 'no') kind = 'boolean'
        if (word === 'null' || word === 'nil' || word === 'undefined' || word === 'None') kind = 'type'
      } else if (j < n && line[j] === '(') {
        kind = 'function'
      } else if (isUpperStart(word) && (language === 'typescript' || language === 'tsx'
        || language === 'c' || language === 'cpp' || language === 'csharp' || language === 'java')) {
        kind = 'type'
      }
      tokens.push({ text: word, kind })
      i = j
      continue
    }

    if (isOperator(ch)) {
      flush('plain')
      let j = i + 1
      while (j < n && isOperator(line.charAt(j))) j += 1
      const op = line.slice(i, j)
      if (/^[(){}[\],.;]+$/.test(op)) {
        tokens.push({ text: op, kind: 'punct' })
      } else {
        tokens.push({ text: op, kind: 'operator' })
      }
      i = j
      continue
    }

    buffer += ch
    i += 1
  }
  flush('plain')
  return tokens
}
