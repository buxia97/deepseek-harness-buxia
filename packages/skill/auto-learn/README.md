# @deepseek-ai/dsh-auto-learn

English | [中文](README.zh.md)

Automatic bug-solving skill learning for the DeepSeek Harness. The plugin watches live sessions for solved problem episodes — a user problem report (or a failing tool result) opens a window, tool failures accumulate, and a user confirmation closes it — then distills the episode into a reusable user-level skill via an auxiliary LLM call and writes `<dshHome>/skills/<name>/SKILL.md`. The local skill provider watches that root, so every future session in every project automatically sees the new skill in its catalog and can invoke it through the `skill` tool: the harness's own learning loop.

The plugin is best-effort by design. Observation, distillation, and write failures are contained and logged; they never surface to the session and never affect the agent loop.

## Problem detection

A per-session `ProblemTracker` state machine opens a window when a user message matches a problem signal (`报错`, `失败`, `error`, `exception`, `bug`, …) or when a tool result fails. Failures accumulate in the window; a later user message matching a confirmation signal (`解决了`, `搞定`, `works`, `fixed`, `solved`, …) closes it as a learned episode. A window is bounded by seq span and retained-line counts, and per-session rate limits (`minIntervalMs`, `maxPerSession`) prevent spam. A successful retry of a previously failing tool is recorded as a solution signal and included in the episode.

## Distillation

`distillSkill` mirrors the session-title-llm call policy: the episode is framed as JSON, the auxiliary route comes from the session's logged `request/header` unless `provider`/`model` overrides are present, the exact dispatchable request is recorded as a log-only `session/auto-learn-request` event before dispatch, and the stream is assembled under timeout and caller cancellation. The model returns a JSON object with a kebab-case `name`, `description`, optional `whenToUse`, and the Markdown `content` body; malformed output, tool calls, non-stop finishes, invalid names, and empty required fields all reject.

## Persistence

`writeLearnedSkill` writes `<dshHome>/skills/<name>/SKILL.md` atomically (temp sibling + rename), creating the bundle directory. A duplicate name is reported as `exists` and never overwritten; invalid drafts are reported as `invalid`. The `user-dsh` root is discovered at rank 400, so the skill is available to every project's sessions.

## Configuration

| Key | Default | Contract |
|---|---|---|
| `enabled` | `true` | Master switch; `false` disables observation entirely. |
| `maxProblemLines` | `6` | Max user problem lines retained per window. |
| `maxAssistantLines` | `8` | Max assistant text lines retained per window. |
| `maxFailures` | `10` | Max tool failures retained per window. |
| `maxWindowSpan` | `200` | Max seq distance a window may span before expiring. |
| `minIntervalMs` | `600000` | Min wall-clock gap between learned episodes per session. |
| `maxPerSession` | `4` | Max episodes learned per session. |
| `maxInputBytes` | `8000` | Max UTF-8 bytes in the distillation prompt. |
| `maxOutputTokens` | `1200` | Auxiliary generation token cap. |
| `timeoutMs` | `60000` | End-to-end distillation deadline. |
| `provider`, `model` | — | Optional explicit distillation route; both or neither. |
| `skillsRoot` | `<dshHome>/skills` | Explicit user skills root override. |

## Model Experience

### Auxiliary distillation request

#### What the model sees

The distillation model receives a fixed system instruction to return a JSON skill object (kebab-case `name`, `description`, optional `whenToUse`, and Markdown `content`) plus one user message containing the JSON-framed problem episode. It never sees the raw session log or the main conversation.

#### Token effect

Each learned episode triggers one auxiliary request sized by the episode and `maxOutputTokens`, separate from the main agent request. It does not add skill text or framing to agent history. The `purpose: 'session-title'` route maps to thinking-disabled on the DeepSeek adapter so the output budget is reserved for the JSON draft.

#### KV Cache effect

No main-request invalidation. The fixed instruction is reusable while the JSON episode changes with each distillation.

## Known Limitations and Deferred Work

- Detection is keyword-based: a problem without a report/confirm signal, or a failure the user fixes without confirming, is not learned.
- Only the user-level `$DSH_HOME/skills` root is written; project-scoped skills and manual editing of generated skills are not covered.
- Distillation uses a JSON-object text contract rather than provider structured output; a model that refuses JSON framing rejects the episode.
- Episodes learned are independent snapshots; deduplication across sessions is limited to the per-session `maxPerSession` cap and the filesystem existence check.
