/**
 * Session problem-window state machine for automatic skill learning.
 *
 * Observes one session's event stream and detects "solved problem" episodes:
 * a user problem report (or a failing tool result) opens a window, tool
 * failures accumulate, and a user confirmation (or a later successful retry)
 * closes it as learned. The window is bounded so a long session cannot grow
 * memory without limit, and a per-session interval limits how often learning
 * triggers.
 *
 * Pure logic — no cordis, no I/O. The plugin feeds events and reads the
 * resulting episodes.
 *
 * @module @deepseek-ai/dsh-auto-learn/learn
 */

/** A failed tool invocation inside a problem window. */
export interface ToolFailure {
  /** Tool name as invoked. */
  readonly toolName: string
  /** Error code when the tool reported a structured failure. */
  readonly code?: string
  /** One-line error summary extracted from the result. */
  readonly summary: string
}

/** One problem episode ready to be distilled into a skill. */
export interface LearnEpisode {
  /** Seq of the event that opened the window. */
  readonly startSeq: number
  /** Seq of the event that confirmed the solution. */
  readonly endSeq: number
  /** User problem-report text lines (bounded). */
  readonly problemText: string[]
  /** Failed tool invocations observed in the window. */
  readonly failures: readonly ToolFailure[]
  /** Successful tool names observed after a failure (retries that worked). */
  readonly retrySuccesses: readonly string[]
  /** Assistant message text lines inside the window (bounded). */
  readonly assistantText: string[]
}

/** Bounded mutable window state per session. */
interface ProblemWindow {
  readonly startSeq: number
  problemText: string[]
  failures: ToolFailure[]
  retrySuccesses: string[]
  assistantText: string[]
  lastFailureSeq: number
}

/** Signals that open, fill, and close a problem window. */
export interface LearnFeed {
  /** A user message text; omit when the message carries no text. */
  readonly userText?: string
  /** A tool result; present on `tool/result` events. */
  readonly toolResult?: {
    readonly toolName: string
    /** Structured error facts when the tool failed. */
    readonly error?: { readonly name: string; readonly code: string }
    /** Whether the result message is flagged as an error. */
    readonly isError: boolean
    /** Bounded result text summary. */
    readonly summary: string
  }
  /** An assistant message text; omit when the message carries no text. */
  readonly assistantText?: string
  /** Event sequence number. */
  readonly seq: number
  /** Unix epoch ms of the event. */
  readonly time: number
}

/** Learning policy for one session. */
export interface LearnPolicy {
  /** Maximum user problem lines retained per window. */
  readonly maxProblemLines: number
  /** Maximum assistant text lines retained per window. */
  readonly maxAssistantLines: number
  /** Maximum tool failures retained per window. */
  readonly maxFailures: number
  /** Maximum events (seq distance) a window may span before expiring. */
  readonly maxWindowSpan: number
  /** Minimum wall-clock gap between two learned episodes. */
  readonly minIntervalMs: number
  /** Maximum episodes learned per session. */
  readonly maxPerSession: number
}

/** Problem-report signal keywords (matched case-insensitively). */
const PROBLEM_PATTERN = /(报错|错误|失败|异常|崩溃|不工作|不能|无法|出错|问题|error|exception|failed|broken|crash|bug)/i

/** Solution-confirmation signal keywords (matched case-insensitively). */
const CONFIRM_PATTERN = /(解决了|搞定了|可以了|成功了|没问题|修好了|修复了|好了|fixed|works|solved|resolved|done)/i

/** Whether a user message text looks like a problem report. */
export function isProblemSignal(text: string): boolean {
  return PROBLEM_PATTERN.test(text)
}

/** Whether a user message text confirms a solution. */
export function isConfirmSignal(text: string): boolean {
  return CONFIRM_PATTERN.test(text)
}

/**
 * Per-session problem-window tracker. Feed events in seq order; `feed()`
 * returns an episode when a user message confirms a solved problem.
 */
export class ProblemTracker {
  private window: ProblemWindow | undefined
  private learnedCount = 0
  private readonly seenRetries = new Set<string>()

  /**
   * @param policy - bounded learning policy for this session.
   */
  constructor(private readonly policy: LearnPolicy) {}

  /**
   * Feed one event and return the closed episode when this event confirmed a
   * solved problem, or `null` when the window stays open.
   * @param feed - the event projection.
   * @returns a learned episode, or `null` when nothing is ready to learn.
   */
  feed(feed: LearnFeed): LearnEpisode | null {
    const { seq } = feed
    if (this.window !== undefined && seq - this.window.startSeq > this.policy.maxWindowSpan) {
      // A stale window is not a solved problem; discard it.
      this.window = undefined
    }
    if (feed.userText !== undefined) {
      return this.onUserText(feed.userText, seq, feed.time)
    }
    if (feed.toolResult !== undefined) {
      this.onToolResult(feed.toolResult, seq)
    } else if (feed.assistantText !== undefined) {
      this.onAssistantText(feed.assistantText)
    }
    return null
  }

  private onUserText(text: string, seq: number, time: number): LearnEpisode | null {
    if (this.window === undefined) {
      if (isProblemSignal(text)) {
        this.open(seq, text)
      }
      return null
    }
    if (isConfirmSignal(text)) {
      return this.close(seq, time)
    }
    if (isProblemSignal(text) && this.window.failures.length === 0) {
      // A problem restated before any failure keeps the window but records the
      // latest phrasing as the primary description.
      this.window.problemText = pushBounded(this.window.problemText, text, this.policy.maxProblemLines)
    }
    return null
  }

  private onToolResult(result: NonNullable<LearnFeed['toolResult']>, seq: number): void {
    if (this.window === undefined) {
      if (result.error !== undefined || result.isError) {
        const window = this.open(seq, result.summary)
        this.recordFailure(window, result)
      }
      return
    }
    if (result.error !== undefined || result.isError) {
      this.recordFailure(this.window, result)
    } else {
      // A successful retry of a previously failing tool is a solution signal.
      const key = result.toolName
      if (this.window.failures.some(failure => failure.toolName === key) && !this.seenRetries.has(key)) {
        this.seenRetries.add(key)
        this.window.retrySuccesses = pushBounded(this.window.retrySuccesses, key, this.policy.maxFailures)
      }
    }
  }

  private onAssistantText(text: string): void {
    if (this.window === undefined) return
    this.window.assistantText = pushBounded(this.window.assistantText, text, this.policy.maxAssistantLines)
  }

  private recordFailure(window: ProblemWindow, result: NonNullable<LearnFeed['toolResult']>): void {
    window.failures = pushBounded(window.failures, {
      toolName: result.toolName,
      ...result.error !== undefined ? { code: result.error.code } : {},
      summary: result.summary,
    }, this.policy.maxFailures)
  }

  private open(seq: number, text: string): ProblemWindow {
    const window: ProblemWindow = {
      startSeq: seq,
      problemText: [text],
      failures: [],
      retrySuccesses: [],
      assistantText: [],
      lastFailureSeq: seq,
    }
    this.window = window
    return window
  }

  private close(endSeq: number, time: number): LearnEpisode | null {
    const window = this.window
    if (window === undefined) return null
    this.window = undefined
    if (window.failures.length === 0) return null
    if (this.learnedCount >= this.policy.maxPerSession) return null
    if (time - this.lastLearnTime < this.policy.minIntervalMs) return null
    this.learnedCount += 1
    this.lastLearnTime = time
    return {
      startSeq: window.startSeq,
      endSeq,
      problemText: [...window.problemText],
      failures: [...window.failures],
      retrySuccesses: [...window.retrySuccesses],
      assistantText: [...window.assistantText],
    }
  }

  /** Whether a window is currently open. */
  isOpen(): boolean {
    return this.window !== undefined
  }

  /** Discard any open window (session ended). */
  reset(): void {
    this.window = undefined
  }

  /** Timestamp of the last learned episode; `-Infinity` before the first. */
  private lastLearnTime = Number.NEGATIVE_INFINITY
}

/** Append one value to a bounded list, dropping the oldest entry when full. */
function pushBounded<T>(list: T[], value: T, max: number): T[] {
  const next = [...list, value]
  return next.length > max ? next.slice(next.length - max) : next
}
