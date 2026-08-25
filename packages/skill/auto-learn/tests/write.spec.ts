import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  renderSkillMarkdown,
  skillDirectory,
  skillExists,
  userSkillsRoot,
  writeLearnedSkill,
} from '../src/write.ts'
import type { SkillDraft } from '../src/distill.ts'

const DRAFT: SkillDraft = {
  name: 'fix-vue-template-compile-error',
  description: '修复 Vue 模板编译错误',
  whenToUse: '当模板编译报错时',
  content: '## Symptom\n模板编译失败。\n\n## Fix\n检查标签闭合。',
}

const tempDirs: string[] = []

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'auto-learn-write-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('renderSkillMarkdown', () => {
  it('renders frontmatter and body', () => {
    const markdown = renderSkillMarkdown(DRAFT)
    expect(markdown).toContain('---\nname: fix-vue-template-compile-error')
    expect(markdown).toContain('description: 修复 Vue 模板编译错误')
    expect(markdown).toContain('whenToUse: 当模板编译报错时')
    expect(markdown).toContain('## Symptom')
  })
})

describe('writeLearnedSkill', () => {
  it('writes a skill bundle SKILL.md under the skills root', async () => {
    const root = await tempRoot()
    const outcome = await writeLearnedSkill(DRAFT, root)
    expect(outcome.kind).toBe('written')
    if (outcome.kind !== 'written') return
    const content = await readFile(outcome.path, 'utf8')
    expect(content).toContain('name: fix-vue-template-compile-error')
    expect(content).toContain('## Fix')
  })

  it('reports an existing skill without overwriting', async () => {
    const root = await tempRoot()
    await writeLearnedSkill(DRAFT, root)
    const outcome = await writeLearnedSkill(DRAFT, root)
    expect(outcome.kind).toBe('exists')
  })

  it('rejects an invalid draft', async () => {
    const root = await tempRoot()
    const outcome = await writeLearnedSkill({ ...DRAFT, name: 'Not A Skill' }, root)
    expect(outcome.kind).toBe('invalid')
  })
})

describe('helpers', () => {
  it('computes the user skills root and skill directory', () => {
    expect(userSkillsRoot('C:/home')).toBe(join('C:/home', 'skills'))
    expect(skillDirectory('C:/home/skills', 'a-b')).toBe(join('C:/home/skills', 'a-b'))
  })

  it('detects an existing skill directory', async () => {
    const root = await tempRoot()
    const directory = skillDirectory(root, 'a-b')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'SKILL.md'), 'x')
    expect(await skillExists(root, 'a-b')).toBe(true)
    expect(await skillExists(root, 'nope')).toBe(false)
  })
})
