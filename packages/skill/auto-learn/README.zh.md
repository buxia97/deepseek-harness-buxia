# @deepseek-ai/dsh-auto-learn

[English](README.md) | 中文

为 DeepSeek Harness 提供的自动化 Bug 解决技能学习能力。插件监听实时会话中的"已解决问题片段"——用户问题描述（或失败的工具结果）打开一个窗口，工具失败不断累积，用户确认消息将其关闭——然后通过辅助 LLM 调用将片段提炼为可复用的用户级技能，并写入 `<dshHome>/skills/<name>/SKILL.md`。本地技能提供者监视该根目录，因此未来任何项目中的每个会话都会自动在目录中看到新技能，并通过 `skill` 工具调用它：这就是 harness 自身的学习闭环。

该插件在设计上尽力而为。观察、提炼和写入失败都会被包含并记录日志；它们绝不会出现在会话中，也绝不会影响代理循环。

## 问题检测

每会话的 `ProblemTracker` 状态机在用户消息匹配问题信号（`报错`、`失败`、`error`、`exception`、`bug` 等）或工具结果失败时打开窗口。失败在窗口中累积；之后匹配确认信号（`解决了`、`搞定`、`works`、`fixed`、`solved` 等）的用户消息将其作为已学习片段关闭。窗口受 seq 跨度与保留行数限制，每会话速率限制（`minIntervalMs`、`maxPerSession`）防止刷屏。先前失败工具的成功重试会被记录为解决方案信号并包含在片段中。

## 提炼

`distillSkill` 遵循 session-title-llm 的调用策略：片段被格式化为 JSON，辅助路由来自会话记录的 `request/header`（除非提供 `provider`/`model` 覆盖），精确的可分发请求在分发前作为仅日志的 `session/auto-learn-request` 事件记录，流在超时和调用方取消下组装。模型返回一个 JSON 对象，包含 kebab-case 的 `name`、`description`、可选的 `whenToUse` 以及 Markdown 的 `content` 正文；格式错误输出、工具调用、非停止结束、无效名称和空必填字段都会被拒绝。

## 持久化

`writeLearnedSkill` 以原子方式（临时同级文件 + 重命名）写入 `<dshHome>/skills/<name>/SKILL.md`，并创建技能包目录。重复名称报告为 `exists`，绝不会被覆盖；无效草稿报告为 `invalid`。`user-dsh` 根目录以 400 优先级被发现，因此该技能对每个项目的会话都可用。

## 配置

| 键 | 默认值 | 契约 |
|---|---|---|
| `enabled` | `true` | 总开关；`false` 时完全禁用观察。 |
| `maxProblemLines` | `6` | 每个窗口保留的最大用户问题行数。 |
| `maxAssistantLines` | `8` | 每个窗口保留的最大助手文本行数。 |
| `maxFailures` | `10` | 每个窗口保留的最大工具失败数。 |
| `maxWindowSpan` | `200` | 窗口在过期前可跨越的最大 seq 距离。 |
| `minIntervalMs` | `600000` | 每会话两次学习片段之间的最小墙钟间隔。 |
| `maxPerSession` | `4` | 每会话最大学习片段数。 |
| `maxInputBytes` | `8000` | 提炼提示的最大 UTF-8 字节数。 |
| `maxOutputTokens` | `1200` | 辅助生成 token 上限。 |
| `timeoutMs` | `60000` | 提炼的端到端截止时间。 |
| `provider`, `model` | — | 可选显式提炼路由；两者同时提供或都不提供。 |
| `skillsRoot` | `<dshHome>/skills` | 显式用户技能根目录覆盖。 |

## Model Experience

### 辅助提炼请求

#### 模型看到什么

提炼模型收到一条固定的系统指令，要求返回一个 JSON 技能对象（kebab-case 的 `name`、`description`、可选的 `whenToUse` 和 Markdown 的 `content`），外加一条包含 JSON 格式化问题片段的用户消息。它永远不会看到原始会话日志或主对话。

#### Token 影响

每个已学习片段触发一次辅助请求，其大小由片段和 `maxOutputTokens` 决定，与主代理请求分离。它不会向代理历史添加技能文本或框架。`purpose: 'session-title'` 路由在 DeepSeek 适配器上映射为禁用思考，因此输出预算保留给 JSON 草稿。

#### KV Cache 影响

无主请求失效。固定指令可复用，而 JSON 片段随每次提炼而变化。

## 已知限制与待办工作

- 检测基于关键词：没有报告/确认信号的问题，或用户修复但未确认的失败，不会被学习。
- 仅写入用户级 `$DSH_HOME/skills` 根目录；项目级技能和生成技能的手动编辑不在范围内。
- 提炼使用 JSON 对象文本契约而非提供者结构化输出；拒绝 JSON 框架的模型会拒绝该片段。
- 学习片段是独立快照；跨会话去重仅限于每会话 `maxPerSession` 上限和文件系统存在性检查。
