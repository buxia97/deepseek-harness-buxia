/**
 * Distill a solved-problem episode into a skill definition through an
 * auxiliary LLM call.
 *
 * Mirrors the session-title-llm call policy: the episode is framed as JSON,
 * the auxiliary route is resolved from the session's logged `request/header`
 * unless configured overrides are present, the request is recorded as a
 * log-only session event before dispatch, and the stream is assembled under
 * timeout and caller cancellation. The model returns a JSON object with the
 * skill's kebab-case `name`, `description`, optional `whenToUse`, and the
 * Markdown `content` body.
 *
 * @module @deepseek-ai/dsh-auto-learn/distill
 */

import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage, BlockAssembler, deepFreeze } from '@deepseek-ai/dsh-llm'
import type { FinishReason, GenerateOptions, Message } from '@deepseek-ai/dsh-llm'
import { deadline, MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import { isSkillName } from '@deepseek-ai/dsh-skill'
import type { LearnEpisode } from './learn.ts'

/** Capability-owned timeout reason code for auto-learn distillation. */
export const AUTO_LEARN_TIMEOUT_CODE = 'AUTO_LEARN_TIMEOUT'

/** Auxiliary model route for one distillation request. */
export interface AutoLearnModelRoute {
  /** Registered LLM provider route. */
  readonly provider: string
  /** Provider model id. */
  readonly model: string
}

/** Distillation request policy. */
export interface DistillConfig {
  /** Maximum UTF-8 bytes in the final JSON-framed user prompt. */
  readonly maxInputBytes: number
  /** Auxiliary generation output-token cap. */
  readonly maxOutputTokens: number
  /** End-to-end auxiliary request deadline in milliseconds. */
  readonly timeoutMs: number
  /** Optional explicit provider route; must be paired with `model`. */
  readonly provider?: string
  /** Optional explicit model id; must be paired with `provider`. */
  readonly model?: string
}

/** Distilled skill draft before filesystem validation. */
export interface SkillDraft {
  /** Kebab-case skill name. */
  readonly name: string
  /** Short routing description. */
  readonly description: string
  /** Optional extra routing guidance. */
  readonly whenToUse?: string
  /** Markdown instruction body. */
  readonly content: string
}

/** Log-only pre-dispatch record of one distillation request. */
export interface AutoLearnRequestEventData {
  /** Exact auxiliary LLM route. */
  readonly route: AutoLearnModelRoute
  /** Exact auxiliary system prompt. */
  readonly system: string
  /** Exact auxiliary message list. */
  readonly messages: Message[]
  /** Exact auxiliary output-token cap. */
  readonly maxTokens: number
  /** Source episode bounds. */
  readonly episode: { readonly startSeq: number; readonly endSeq: number }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Log-only pre-dispatch record of one auto-learn distillation request. */
    'session/auto-learn-request': AutoLearnRequestEventData
  }
}

/** Validate and detach the distillation policy. */
export function resolveDistillConfig(config: DistillConfig): DistillConfig {
  assertPositiveInteger('maxInputBytes', config.maxInputBytes)
  assertPositiveInteger('maxOutputTokens', config.maxOutputTokens)
  assertPositiveInteger('timeoutMs', config.timeoutMs)
  if (config.timeoutMs > MAX_TIMER_DELAY_MS) {
    throw new Error(`auto-learn: timeoutMs must not exceed ${MAX_TIMER_DELAY_MS}`)
  }
  const hasProvider = config.provider !== undefined
  const hasModel = config.model !== undefined
  if (hasProvider !== hasModel) {
    throw new Error('auto-learn: provider and model must be supplied together')
  }
  if (hasProvider
    && (typeof config.provider !== 'string' || config.provider.length === 0
      || typeof config.model !== 'string' || config.model.length === 0)) {
    throw new Error('auto-learn: provider and model overrides must be non-empty strings')
  }
  return deepFreeze({ ...config })
}

function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`auto-learn: ${name} must be a positive integer`)
  }
}

/** Stable system instruction for skill distillation. */
function systemPrompt(): string {
  return [
    'You distill a solved programming problem into a reusable skill.',
    'The skill will be loaded by an AI coding agent in future sessions to fix the same class of problem.',
    'Return ONLY a JSON object with exactly these fields:',
    '  "name": kebab-case lowercase ASCII identifier, e.g. "fix-vue-template-compile-error"',
    '  "description": one short sentence routing the agent to this skill when the problem appears',
    '  "whenToUse": optional one-sentence guidance on when to load this skill',
    '  "content": Markdown instructions: symptom, root cause, and concrete fix steps with code where useful',
    'No prose outside the JSON object. Escape JSON string values properly.',
  ].join('\n')
}

/** Frame the episode as JSON so user text cannot break structural delimiters. */
function frameEpisode(episode: LearnEpisode): string {
  return `Distill a skill from this JSON episode of a solved problem:\n${JSON.stringify(episode)}`
}

/** Translate terminal finish reasons into an auxiliary-call failure. */
function finishError(finish: FinishReason): Error | undefined {
  switch (finish.kind) {
    case 'stop':
      return undefined
    case 'error':
    case 'aborted': {
      const error = new Error(finish.failure.message) as Error & { code?: string }
      error.code = finish.failure.code
      return error
    }
    case 'max-tokens':
      return new Error('auto-learn: distillation output reached maxOutputTokens')
    case 'tool-calls':
      return new Error('auto-learn: distillation model unexpectedly requested a tool')
    default:
      return new Error(`auto-learn: unsupported finish reason "${String((finish as { kind?: unknown }).kind)}"`)
  }
}

/** Parse and validate the model's JSON draft. */
export function parseSkillDraft(raw: string): SkillDraft {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('auto-learn: distillation model produced invalid JSON')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('auto-learn: distillation JSON must be an object')
  }
  const value = parsed as Record<string, unknown>
  const name = typeof value.name === 'string' ? value.name.trim() : ''
  const description = typeof value.description === 'string' ? value.description.trim() : ''
  const whenToUse = typeof value.whenToUse === 'string' ? value.whenToUse.trim() : undefined
  const content = typeof value.content === 'string' ? value.content.trim() : ''
  if (!isSkillName(name)) {
    throw new Error(`auto-learn: invalid skill name "${name}"`)
  }
  if (description.length === 0) {
    throw new Error('auto-learn: skill description is required')
  }
  if (content.length === 0) {
    throw new Error('auto-learn: skill content is required')
  }
  return deepFreeze({
    name,
    description,
    ...whenToUse !== undefined && whenToUse.length > 0 ? { whenToUse } : {},
    content,
  })
}

/**
 * Distill one solved-problem episode into a skill draft.
 * @param ctx - context exposing the LLM service and session append.
 * @param config - validated distillation policy.
 * @param route - auxiliary model route.
 * @param episode - the solved-problem episode to distill.
 * @param appendRequest - records the exact dispatchable request on the session.
 * @param signal - caller cancellation.
 * @returns the validated skill draft.
 */
export async function distillSkill(
  ctx: Context,
  config: DistillConfig,
  route: AutoLearnModelRoute,
  episode: LearnEpisode,
  appendRequest: (data: AutoLearnRequestEventData) => void,
  signal: AbortSignal,
): Promise<SkillDraft> {
  signal.throwIfAborted()
  const framedInput = frameEpisode(episode)
  const inputBytes = Buffer.byteLength(framedInput, 'utf8')
  if (inputBytes > config.maxInputBytes) {
    throw new Error(`auto-learn: input is ${inputBytes} bytes, exceeding maxInputBytes ${config.maxInputBytes}`)
  }
  const messages: Message[] = [createUserMessage({
    content: [{ type: 'text', text: framedInput }],
    source: { kind: 'plugin', plugin: 'dsh-auto-learn' },
  })]
  const system = systemPrompt()
  using callDeadline = deadline(signal, config.timeoutMs, AUTO_LEARN_TIMEOUT_CODE)
  const options: GenerateOptions = deepFreeze({
    provider: route.provider,
    model: route.model,
    messages,
    system,
    maxTokens: config.maxOutputTokens,
    purpose: 'session-title',
    signal: callDeadline.signal,
  })
  appendRequest({
    route,
    system,
    messages,
    maxTokens: config.maxOutputTokens,
    episode: { startSeq: episode.startSeq, endSeq: episode.endSeq },
  })
  callDeadline.signal.throwIfAborted()
  const assembler = new BlockAssembler()
  for await (const chunk of ctx.llm.stream(options)) {
    callDeadline.signal.throwIfAborted()
    assembler.push(chunk)
  }
  callDeadline.signal.throwIfAborted()
  const terminalError = finishError(assembler.finish)
  if (terminalError !== undefined) throw terminalError
  const blocks = assembler.blocks()
  if (blocks.some(block => block.type === 'tool-call')) {
    throw new Error('auto-learn: distillation output must contain text only')
  }
  const text = blocks
    .filter((block): block is Extract<(typeof blocks)[number], { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join(' ')
  return parseSkillDraft(text)
}
