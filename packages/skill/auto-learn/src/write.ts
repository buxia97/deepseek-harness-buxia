/**
 * Persist a distilled skill draft as a user-level filesystem skill.
 *
 * Writes `<dshHome>/skills/<name>/SKILL.md` — the `user-dsh` root the local
 * skill provider discovers at rank 400, so every future session in every
 * project automatically sees the skill in its catalog and can invoke it.
 * Writes are atomic (temp sibling + rename) and refuse to overwrite an
 * existing skill of the same name; a duplicate is reported, not clobbered.
 *
 * @module @deepseek-ai/dsh-auto-learn/write
 */

import { access, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { isSkillName } from '@deepseek-ai/dsh-skill'
import type { SkillDraft } from './distill.ts'

/** Outcome of one persistence attempt. */
export type WriteOutcome =
  /** The skill was written to disk. */
  | { readonly kind: 'written'; readonly path: string }
  /** A skill with the same name already exists; nothing was written. */
  | { readonly kind: 'exists'; readonly path: string }
  /** The draft is invalid; nothing was written. */
  | { readonly kind: 'invalid'; readonly reason: string }

/** Serialize a draft as a skill bundle `SKILL.md`. */
export function renderSkillMarkdown(draft: SkillDraft): string {
  const frontmatter: string[] = ['---', `name: ${draft.name}`, `description: ${draft.description}`]
  if (draft.whenToUse !== undefined) frontmatter.push(`whenToUse: ${draft.whenToUse}`)
  frontmatter.push('---')
  return `${frontmatter.join('\n')}\n\n${draft.content.trim()}\n`
}

/**
 * Persist one draft into the user skills root.
 * @param draft - the validated skill draft.
 * @param skillsRoot - absolute user skills root (`<dshHome>/skills`).
 * @returns the write outcome; never throws for a missing/duplicate target.
 */
export async function writeLearnedSkill(draft: SkillDraft, skillsRoot: string): Promise<WriteOutcome> {
  if (!isSkillName(draft.name)) {
    return { kind: 'invalid', reason: `invalid skill name "${draft.name}"` }
  }
  if (draft.description.trim().length === 0) {
    return { kind: 'invalid', reason: 'skill description is required' }
  }
  if (draft.content.trim().length === 0) {
    return { kind: 'invalid', reason: 'skill content is required' }
  }
  const directory = join(skillsRoot, draft.name)
  const path = join(directory, 'SKILL.md')
  if (await skillExists(skillsRoot, draft.name)) {
    return { kind: 'exists', path }
  }
  await mkdir(directory, { recursive: true })
  await writeFileAtomic(path, renderSkillMarkdown(draft), { mode: 0o644, dirMode: 0o755 })
  return { kind: 'written', path }
}

/** The user skills directory beneath a resolved harness home. */
export function userSkillsRoot(dshHome: string): string {
  return join(dshHome, 'skills')
}

/** The skill bundle directory for one name beneath a skills root. */
export function skillDirectory(skillsRoot: string, name: string): string {
  return join(skillsRoot, name)
}

/** Whether the skill bundle directory for one name already exists. */
export async function skillExists(skillsRoot: string, name: string): Promise<boolean> {
  try {
    await access(skillDirectory(skillsRoot, name))
    return true
  } catch {
    return false
  }
}
