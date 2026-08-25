import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { CallId, LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session'
import {
  distillSkill,
  parseSkillDraft,
  resolveDistillConfig,
  AUTO_LEARN_TIMEOUT_CODE,
} from '../src/distill.ts'
import type { DistillConfig } from '../src/distill.ts'
import type { LearnEpisode } from '../src/learn.ts'

class ScriptedAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  constructor(private readonly script: readonly StreamChunk[]) {
    super()
  }

  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield * this.script
  }
}

const CONFIG: DistillConfig = {
  maxInputBytes: 8_000,
  maxOutputTokens: 512,
  timeoutMs: 5_000,
}

const ROUTE = { provider: 'deepseek-official', model: 'deepseek-v4-flash' } as const

const EPISODE: LearnEpisode = {
  startSeq: 1,
  endSeq: 4,
  problemText: ['页面报错了'],
  failures: [{ toolName: 'bash', code: 'EXIT_1', summary: 'exit code 1' }],
  retrySuccesses: [],
  assistantText: ['我修复了模板语法'],
}

async function setup(ctx: Context, adapter: ScriptedAdapter): Promise<void> {
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  ctx.llm.registerAdapter(['deepseek-official'], adapter)
}

describe('resolveDistillConfig', () => {
  it('validates required positive integers', () => {
    expect(() => resolveDistillConfig({ ...CONFIG, maxInputBytes: 0 })).toThrow(/maxInputBytes/)
    expect(() => resolveDistillConfig({ ...CONFIG, timeoutMs: 2_147_483_648 })).toThrow(/timeoutMs/)
  })

  it('requires provider and model together', () => {
    expect(() => resolveDistillConfig({ ...CONFIG, provider: 'p' })).toThrow(/together/)
  })
})

describe('parseSkillDraft', () => {
  it('parses a valid draft', () => {
    const draft = parseSkillDraft(JSON.stringify({
      name: 'fix-vue-template-compile-error',
      description: '修复 Vue 模板编译错误',
      whenToUse: '当模板编译报错时',
      content: '## Symptom\n编译失败',
    }))
    expect(draft.name).toBe('fix-vue-template-compile-error')
    expect(draft.whenToUse).toBe('当模板编译报错时')
    expect(draft.content).toContain('Symptom')
  })

  it('rejects an invalid skill name', () => {
    expect(() => parseSkillDraft(JSON.stringify({
      name: 'Not A Skill',
      description: 'x',
      content: 'y',
    }))).toThrow(/invalid skill name/)
  })

  it('rejects missing description or content', () => {
    expect(() => parseSkillDraft(JSON.stringify({ name: 'a-b', description: '', content: 'y' })))
      .toThrow(/description/)
    expect(() => parseSkillDraft(JSON.stringify({ name: 'a-b', description: 'x', content: '' })))
      .toThrow(/content/)
  })

  it('rejects invalid JSON', () => {
    expect(() => parseSkillDraft('not json')).toThrow(/invalid JSON/)
  })
})

describe('distillSkill', () => {
  it('calls the route and returns the parsed draft', async () => {
    const ctx = new Context()
    const script: StreamChunk[] = [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: '{"name":"fix-a-b","description":"d","content":"c"}' },
      { type: 'finish', reason: { kind: 'stop' } },
    ]
    const adapter = new ScriptedAdapter(script)
    await setup(ctx, adapter)
    const append = vi.fn()
    const draft = await distillSkill(ctx, CONFIG, ROUTE, EPISODE, append, new AbortController().signal)
    expect(draft.name).toBe('fix-a-b')
    expect(adapter.requests).toHaveLength(1)
    expect(adapter.requests[0]?.provider).toBe('deepseek-official')
    expect(append).toHaveBeenCalledTimes(1)
  })

  it('rejects when the model asks for a tool', async () => {
    const ctx = new Context()
    const script: StreamChunk[] = [
      { type: 'block-start', index: 0, blockType: 'tool-call' },
      { type: 'tool-call-delta', index: 0, id: CallId('c1'), name: 'bash', argumentsDelta: '{}' },
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ]
    const adapter = new ScriptedAdapter(script)
    await setup(ctx, adapter)
    await expect(distillSkill(ctx, CONFIG, ROUTE, EPISODE, vi.fn(), new AbortController().signal))
      .rejects.toThrow(/tool/)
  })

  it('applies the timeout', async () => {
    const ctx = new Context()
    class NeverAdapter extends LlmAdapter {
      override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        const signal = options.signal
        if (signal === undefined) throw new Error('expected signal')
        await new Promise<never>((_resolve, reject) => {
          const rejectAbort = (): void => reject(signal.reason)
          if (signal.aborted) {
            rejectAbort()
            return
          }
          signal.addEventListener('abort', rejectAbort, { once: true })
        })
      }
    }
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SessionStore)
    ctx.llm.registerAdapter(['deepseek-official'], new NeverAdapter())
    await expect(distillSkill(
      ctx,
      { ...CONFIG, timeoutMs: 50 },
      ROUTE,
      EPISODE,
      vi.fn(),
      new AbortController().signal,
    )).rejects.toMatchObject({ code: AUTO_LEARN_TIMEOUT_CODE })
  })
})
