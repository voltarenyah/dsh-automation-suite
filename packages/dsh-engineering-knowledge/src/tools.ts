/**
 * The five knowledge-base tools.
 *
 * Retrieval is two-stage on purpose: `kb_recall` returns bounded summary cards,
 * the model decides which (0–2) are worth reading, and `kb_read` returns the
 * selected text. Dumping the top-K bodies into the context is exactly the
 * "irrelevant text fills the window" failure the design avoids.
 *
 * Writes are one-way and user-gated: `kb_propose` always writes `draft`;
 * `kb_set_status` promotes to `active` only after the user confirms.
 *
 * @module dsh-engineering-knowledge/tools
 */

import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Logger } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'

import type { PluginConfig } from './config.js'
import { KbError } from './errors.js'
import {
  asList,
  collectSections,
  findBlockObject,
  parseAnchor,
  parseFrontMatter,
  serializeEntry,
  todayIso,
  validateEntry,
  type FieldValue,
  type Issue,
} from './frontmatter.js'
import {
  buildBody,
  digestOf,
  ensureSkeleton,
  entryPathFor,
  isSlug,
  loadKb,
  recall,
  validateEnvFor,
  workspaceRoot,
  writeIndexArtifacts,
  type KbEntry,
  type KbRepo,
} from './kb.js'
import { defineKbTool, failedOutcome, okOutcome } from './outcome.js'

/** Runtime dependencies of every tool. */
export interface ToolDependencies {
  config: PluginConfig
  log: Logger
}

function issueText(issue: Issue): string {
  return `${issue.code}: ${issue.message}`
}

function warningText(repo: { warnings: Issue[] }): string[] {
  return repo.warnings.map(issueText)
}

function repoOrFail(workspace: string, config: PluginConfig): KbRepo {
  const repo = loadKb(workspace, config)
  if (repo.errors.some((error) => error.code === 'E_KB_MISSING')) {
    throw new KbError('kb_missing', `kb/ does not exist in ${workspace}. Call kb_reindex to create the skeleton, then propose entries.`)
  }
  return repo
}

function entryOf(repo: { entries: KbEntry[] }, slug: string): KbEntry | null {
  return repo.entries.find((entry) => entry.slug === slug) ?? null
}

/** The card text for one hit; bounded by the caller. */
function cardOf(hit: ReturnType<typeof recall>[number], index: number): string {
  const entry = hit.entry
  const data = entry.data
  return [
    `${index + 1}. ${String(data['title'] ?? '')}  [${String(data['kind'] ?? '')} · ${String(data['status'] ?? '')} · ${String(data['confidence'] ?? '')} · ${entry.freshness.state}]`,
    `   ${entry.file} · ${entry.anchors.join(', ')}`,
    `   ${String(data['summary'] ?? '')}`,
    `   why: ${hit.why.join(' · ')}`,
  ].join('\n')
}

/** `kb_recall`: ranked summary cards, never bodies. */
export function recallTool(deps: ToolDependencies): ToolDefinition {
  return defineKbTool({
    name: 'kb_recall',
    description:
      'Search the engineering knowledge base and return ranked SUMMARY CARDS only (no body text). Use it when a question touches a concrete device or block, a fault, or a TIA/Openness pitfall. ' +
      'Pass at least one of: query (free text), anchors (e.g. "block:PEI_1/FB/051_SingleServoControl", "PEI_1/FB/051_SingleServoControl", or a block name), tags (e.g. "dev:PEI_1", "fault:comms"). ' +
      'Cards show why each entry matched and whether its anchored block changed since the entry was written. Read at most 0-2 of them with kb_read — do not read every card — and cite the slug you used.',
    parameters: {
      query: { type: 'string', description: 'Free text over titles, summaries and bodies (e.g. "timer array instance").' },
      anchors: { type: 'array', items: { type: 'string' }, description: 'Device or block anchors, with or without the dev:/block: prefix; a bare block name is also accepted.' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Exact tags to intersect (dev:, fault:, topic:, safety:, tia: …).' },
      limit: { type: 'integer', description: 'Maximum cards (default 5, clamped to 1..10).' },
      include_archived: { type: 'boolean', description: 'Also return archived entries (default false).' },
    },
    async execute(args, exec) {
      try {
        const workspace = workspaceRoot(exec)
        const repo = repoOrFail(workspace, deps.config)
        const hasSignal = (args.query ?? '').trim() !== '' || (args.anchors ?? []).length > 0 || (args.tags ?? []).length > 0
        if (!hasSignal) throw new KbError('kb_query_missing', 'Pass at least one of query, anchors or tags; an unbounded search is not useful.')
        const hits = recall(repo, {
          query: args.query,
          anchors: args.anchors,
          tags: args.tags,
          limit: args.limit,
          includeArchived: args.include_archived === true,
        })
        const warnings = warningText(repo)
        if (hits.length === 0) {
          return okOutcome('kb_recall', 'No entry matched.', { hits: [], entries: repo.entries.length }, {
            details: [
              `${repo.entries.length} entr${repo.entries.length === 1 ? 'y' : 'ies'} searched; nothing scored above zero.`,
              'Try a block name, a device tag, or a broader query; if the knowledge does not exist yet, finish the investigation and propose an entry.',
            ],
            warnings,
          })
        }
        const details: string[] = []
        let budget = 1800
        let shown = 0
        for (const [index, hit] of hits.entries()) {
          const card = cardOf(hit, index)
          if (shown > 0 && card.length + 2 > budget) break
          details.push(card)
          budget -= card.length + 2
          shown += 1
        }
        if (hits.length > shown) details.push(`… ${hits.length - shown} more stored match(es); narrow anchors/tags or raise limit.`)
        return okOutcome('kb_recall', `${hits.length} candidate(s); read the cards, then call kb_read for 0-2 that match.`, {
          hits: hits.map((hit) => ({
            slug: hit.entry.slug,
            title: hit.entry.data['title'],
            status: hit.entry.data['status'],
            confidence: hit.entry.data['confidence'],
            freshness: hit.entry.freshness.state,
            score: hit.score,
            why: hit.why,
          })),
        }, { details, warnings })
      } catch (error) {
        return failedOutcome('kb_recall', error)
      }
    },
  })
}

/** `kb_read`: one entry, optionally one section, hard-capped. */
export function readTool(deps: ToolDependencies): ToolDefinition {
  return defineKbTool({
    name: 'kb_read',
    description:
      'Read one knowledge entry chosen from kb_recall cards. Returns the entry header (kind, status, confidence, freshness, anchors) plus either one `## section` or the body, hard-capped. ' +
      'Use only entries whose summary directly answers the current question; do not read the base to "look around". When the anchored block changed since the entry was written, say so before relying on it.',
    parameters: {
      slug: { type: 'string', required: true, description: 'The slug from a kb_recall card, e.g. "single-servo-timer-array-instances".' },
      section: { type: 'string', description: 'Optional section heading without "## " (结论 / 现象与条件 / 依据 / 处置与验证 / 相关).' },
      max_chars: { type: 'integer', description: 'Body budget (default 3000, clamped to 500..6000).' },
    },
    async execute(args, exec) {
      try {
        const workspace = workspaceRoot(exec)
        const repo = repoOrFail(workspace, deps.config)
        if (!isSlug(args.slug)) throw new KbError('kb_slug_invalid', `"${args.slug}" is not a legal slug.`)
        const located = entryPathFor(repo, args.slug)
        const text = readFileSync(located.file, 'utf8')
        const parsed = parseFrontMatter(text)
        if (parsed.data === null) throw new KbError('kb_invalid', `kb/${args.slug}.md has invalid front matter.`, { issues: parsed.errors.map(issueText) })
        const entry = entryOf(repo, args.slug)
        const data = parsed.data
        const sections = collectSections(parsed.body).sections
        const budget = Math.max(500, Math.min(6000, args.max_chars ?? 3000))
        const header = [
          `${String(data['title'] ?? '')} (${args.slug})`,
          `${String(data['kind'] ?? '')} · ${String(data['status'] ?? '')} · ${String(data['confidence'] ?? '')} · freshness: ${entry?.freshness.state ?? 'unknown'}`,
          `anchors: ${asList(data['anchors']).join(', ')}`,
          `summary: ${String(data['summary'] ?? '')}`,
          `source: ${located.inArchive ? `kb/_archive/${args.slug}.md` : `kb/${args.slug}.md`}`,
        ]
        if (args.section !== undefined && args.section.trim() !== '') {
          const section = args.section.replace(/^##\s+/u, '').trim()
          const body = sections.get(section)
          if (body === undefined) {
            throw new KbError('kb_section_not_found', `Entry ${args.slug} has no section "## ${section}".`, {
              available: [...sections.keys()],
            })
          }
          const clipped = body.trim().length <= budget ? body.trim() : `${body.trim().slice(0, budget)}\n… (truncated; raise max_chars or read another section)`
          return okOutcome('kb_read', `${args.slug} · ## ${section}`, {
            slug: args.slug,
            section,
            sections: [...sections.keys()],
            freshness: entry?.freshness ?? null,
          }, { details: [...header, '', `## ${section}`, clipped] })
        }
        const full = parsed.body.trim()
        const clipped = full.length <= budget ? full : `${full.slice(0, budget)}\n… (truncated; use section= to read one heading)`
        return okOutcome('kb_read', `${args.slug} · full body`, {
          slug: args.slug,
          sections: [...sections.keys()],
          freshness: entry?.freshness ?? null,
        }, { details: [...header, '', clipped] })
      } catch (error) {
        return failedOutcome('kb_read', error)
      }
    },
  })
}

/** `kb_propose`: validate and write a draft (or append evidence to an entry). */
export function proposeTool(deps: ToolDependencies): ToolDefinition {
  return defineKbTool({
    name: 'kb_propose',
    description:
      'Write a DRAFT knowledge entry after a conversation produced a reusable conclusion that the code cannot tell: it must be reusable, not readable from the graph/XML alone, backed by evidence, and anchored to a device or block. ' +
      'The tool generates the YAML and validates anchors against source/<device>/_evidence.json, tags against kb/_vocab.yml, and the required sections; do not write Markdown yourself. ' +
      'New entries are always status: draft — tell the user what you recorded and ask whether to promote it; call kb_set_status(active) only after the user confirms. ' +
      'If the slug already exists, read it first; use append: true only to add new evidence to that same entry (never to create a "v2").',
    parameters: {
      slug: { type: 'string', required: true, description: 'File name without .md: 2-6 lowercase ASCII words joined by hyphens, e.g. "single-servo-timer-array-instances".' },
      title: { type: 'string', required: true, description: 'One-line title; the body H1 is generated from it.' },
      summary: { type: 'string', required: true, description: 'One-sentence conclusion, ≤80 characters; used by recall cards and INDEX.' },
      kind: { type: 'string', required: true, enum: ['program-note', 'fault-case', 'device-note', 'tia-note'], description: 'program-note = block convention/logic; fault-case = a diagnosed fault; device-note = device behaviour; tia-note = TIA/Openness pitfall.' },
      confidence: { type: 'string', enum: ['verified', 'observed', 'hypothesis'], description: 'verified needs an 依据 section; hypothesis forces status: draft.' },
      anchors: { type: 'array', required: true, items: { type: 'string' }, description: 'At least one dev:<device> or block:<device>/<OB|FB|FC|DB|UDT>/<name>; v1 validates both.' },
      tags: { type: 'array', required: true, items: { type: 'string' }, description: 'Tags present in kb/_vocab.yml, e.g. ["dev:PEI_1","role:plc","topic:servo"].' },
      device: { type: 'string', description: 'Device name; derived from the first dev: anchor when omitted.' },
      evidence: { type: 'array', items: { type: 'string' }, description: 'Evidence pointers such as "path:line" or a tool call; keep them verifiable.' },
      related: { type: 'array', items: { type: 'string' }, description: 'Related slugs or workspace paths.' },
      conclusion: { type: 'string', required: true, description: 'The answer, ≤10 lines; the reader must be able to decide from this alone.' },
      phenomena: { type: 'string', description: 'Optional: when/where this holds (version, device, conditions).' },
      justification: { type: 'string', description: 'Optional: how it was established; required when confidence is verified.' },
      handling: { type: 'string', description: 'Optional: how to use the knowledge and how to re-verify it.' },
      append: { type: 'boolean', description: 'Append a dated supplement to an existing entry instead of creating a new one (default false).' },
    },
    async execute(args, exec) {
      try {
        const workspace = workspaceRoot(exec)
        let repo = repoOrFail(workspace, deps.config)
        if (!isSlug(args.slug)) throw new KbError('kb_slug_invalid', `"${args.slug}" is not a legal slug (2-6 lowercase words joined by hyphens).`)
        const today = todayIso()
        const anchors = args.anchors.map((anchor) => anchor.trim()).filter((anchor) => anchor !== '')
        const blockAnchors = anchors.map(parseAnchor).filter((anchor) => anchor.kind === 'block' && anchor.key !== null)
        const env = validateEnvFor(repo)
        const fingerprints: string[] = []
        for (const anchor of blockAnchors) {
          const ledger = env.evidence(anchor.device)
          if (ledger.status !== 'ok') continue
          const object = findBlockObject(ledger.objects, anchor)
          const digest = object === null ? null : digestOf(object)
          if (digest !== null && anchor.key !== null) fingerprints.push(`${anchor.key}@${digest}`)
        }
        const device = args.device ?? anchors.find((anchor) => anchor.startsWith('dev:'))?.slice(4) ?? ''
        const body = buildBody({
          title: args.title,
          conclusion: args.conclusion,
          phenomena: args.phenomena,
          justification: args.justification,
          handling: args.handling,
          related: args.related?.join(', '),
        })
        const data: Record<string, FieldValue> = {
          title: args.title,
          summary: args.summary,
          kind: args.kind,
          status: 'draft',
          confidence: args.confidence ?? 'observed',
          created: today,
          updated: today,
          device,
          tags: args.tags,
          anchors,
          fingerprints,
          evidence: args.evidence ?? [],
          related: args.related ?? [],
        }

        const live = join(repo.kbDir, `${args.slug}.md`)
        const archived = join(repo.kbDir, '_archive', `${args.slug}.md`)
        const existing = existsSync(live) ? live : existsSync(archived) ? archived : null
        if (existing !== null && args.append !== true) {
          throw new KbError('kb_slug_taken', `kb/${args.slug}.md already exists. Read it with kb_read before writing; use append: true to add evidence to the same entry, or pick a new slug.`)
        }

        if (existing !== null) {
          const previous = parseFrontMatter(readFileSync(existing, 'utf8'))
          if (previous.data === null) throw new KbError('kb_invalid', `Existing kb/${args.slug}.md has invalid front matter.`)
          if (previous.data['status'] === 'archived') throw new KbError('kb_archived', `kb/${args.slug}.md is archived and read-only; propose a new entry instead.`)
          const stamped = `${today} ${new Date().toTimeString().slice(0, 5)}`
          const merged: Record<string, FieldValue> = {
            ...previous.data,
            updated: today,
            evidence: [...new Set([...asList(previous.data['evidence']), ...(args.evidence ?? [])])],
            related: [...new Set([...asList(previous.data['related']), ...(args.related ?? [])])],
            fingerprints: [...new Set([...asList(previous.data['fingerprints']), ...fingerprints])],
          }
          const supplement = `\n## 补充（${stamped}）\n\n${args.conclusion.trim()}\n${args.justification === undefined ? '' : `\n${args.justification.trim()}\n`}`
          const mergedBody = `${previous.body.trimEnd()}\n${supplement}`
          const validation = validateEntry({ slug: args.slug, data: merged, body: mergedBody, inArchive: existing === archived, env })
          if (validation.errors.length > 0) {
            throw new KbError('kb_invalid', `The supplemented entry does not validate.`, { issues: validation.errors.map(issueText) })
          }
          writeFileSync(existing, serializeEntry(merged, mergedBody), 'utf8')
          repo = loadKb(workspace, deps.config)
          const written = writeIndexArtifacts(workspace, deps.config, repo.entries)
          return okOutcome('kb_propose', `Appended evidence to ${portable(workspace, existing)}; it stays ${String(merged['status'])}.`, {
            slug: args.slug,
            path: portable(workspace, existing),
            status: merged['status'],
            index: written.index,
          }, { details: [ `Updated ${written.index} and ${written.json}.`, 'Tell the user what was added; no status change was made.' ] })
        }

        const validation = validateEntry({ slug: args.slug, data, body, inArchive: false, env })
        if (validation.errors.length > 0) {
          throw new KbError('kb_invalid', `The proposed entry does not validate (${validation.errors.length} issue(s)).`, {
            issues: validation.errors.slice(0, 12).map(issueText),
          })
        }
        mkdirSync(repo.kbDir, { recursive: true })
        writeFileSync(live, serializeEntry(data, body), 'utf8')
        repo = loadKb(workspace, deps.config)
        const written = writeIndexArtifacts(workspace, deps.config, repo.entries)
        return okOutcome('kb_propose', `Wrote draft kb/${args.slug}.md (${validation.warnings.length} warning(s)).`, {
          slug: args.slug,
          path: `kb/${args.slug}.md`,
          status: 'draft',
          index: written.index,
        }, {
          details: [
            `Also wrote ${written.index} and ${written.json}.`,
            'Tell the user what you recorded and ask whether to promote it: kb_set_status(active).',
          ],
          warnings: validation.warnings.map(issueText),
        })
      } catch (error) {
        return failedOutcome('kb_propose', error)
      }
    },
  })
}

function portable(workspace: string, absolute: string): string {
  return absolute.startsWith(workspace) ? absolute.slice(workspace.length).replace(/^[\\/]/u, '').replace(/\\/gu, '/') : absolute
}

/** `kb_set_status`: promote after confirmation, or archive. */
export function setStatusTool(deps: ToolDependencies): ToolDefinition {
  return defineKbTool({
    name: 'kb_set_status',
    description:
      'Change an entry\'s lifecycle: draft → active after the USER confirms the conclusion is correct, or draft/active → archived when it is superseded or proven wrong. ' +
      'Archiving moves the file under kb/_archive/. No other transitions are allowed: never promote a hypothesis, and never silently rewrite an archived entry.',
    parameters: {
      slug: { type: 'string', required: true, description: 'Entry slug.' },
      status: { type: 'string', required: true, enum: ['active', 'archived'], description: 'Target status.' },
      note: { type: 'string', description: 'Optional short reason, recorded in the reply (not in the file).' },
    },
    async execute(args, exec) {
      try {
        const workspace = workspaceRoot(exec)
        const repo = repoOrFail(workspace, deps.config)
        const located = entryPathFor(repo, args.slug)
        const parsed = parseFrontMatter(readFileSync(located.file, 'utf8'))
        if (parsed.data === null) throw new KbError('kb_invalid', `kb/${args.slug}.md has invalid front matter.`)
        const current = String(parsed.data['status'] ?? '')
        const target = args.status
        if (current === target) {
          return okOutcome('kb_set_status', `${args.slug} is already ${target}.`, { slug: args.slug, status: target })
        }
        const allowed =
          (current === 'draft' && (target === 'active' || target === 'archived')) ||
          (current === 'active' && target === 'archived')
        if (!allowed) throw new KbError('kb_transition_refused', `Refused ${current} → ${target} for ${args.slug}; only draft→active, draft→archived and active→archived are allowed.`)
        if (target === 'active' && parsed.data['confidence'] === 'hypothesis') {
          throw new KbError('kb_hypothesis_refused', 'A hypothesis cannot become active; gather evidence and update it first.')
        }
        const data: Record<string, FieldValue> = { ...parsed.data, status: target, updated: todayIso() }
        if (target === 'active') {
          writeFileSync(located.file, serializeEntry(data, parsed.body), 'utf8')
        } else {
          const archiveDir = join(repo.kbDir, '_archive')
          mkdirSync(archiveDir, { recursive: true })
          const targetFile = join(archiveDir, `${args.slug}.md`)
          writeFileSync(targetFile, serializeEntry(data, parsed.body), 'utf8')
          unlinkSync(located.file)
        }
        const reloaded = loadKb(workspace, deps.config)
        const written = writeIndexArtifacts(workspace, deps.config, reloaded.entries)
        return okOutcome('kb_set_status', `${args.slug} is now ${target}${args.note === undefined ? '' : ` (${args.note})`}.`, {
          slug: args.slug,
          status: target,
          path: target === 'archived' ? `kb/_archive/${args.slug}.md` : `kb/${args.slug}.md`,
          index: written.index,
        }, { details: [`Updated ${written.index} and ${written.json}.`] })
      } catch (error) {
        return failedOutcome('kb_set_status', error)
      }
    },
  })
}

/** `kb_reindex`: validate everything and rebuild both derived artefacts. */
export function reindexTool(deps: ToolDependencies): ToolDefinition {
  return defineKbTool({
    name: 'kb_reindex',
    description:
      'Validate the whole knowledge base and rebuild kb/INDEX.md plus .dsh/kb/index.json. Use after manual edits. If kb/ is absent it first creates the skeleton (README, _vocab.yml, template). ' +
      'Refuses to write the index while any entry fails validation and reports the issues.',
    parameters: {},
    async execute(_args, exec) {
      try {
        const workspace = workspaceRoot(exec)
        let repo = loadKb(workspace, deps.config)
        let bootstrapped: string[] = []
        if (repo.errors.some((error) => error.code === 'E_KB_MISSING')) {
          bootstrapped = ensureSkeleton(workspace, deps.config)
          repo = loadKb(workspace, deps.config)
        }
        const env = validateEnvFor(repo)
        const issues: Issue[] = []
        for (const entry of repo.entries) {
          const validation = validateEntry({ slug: entry.slug, data: entry.data, body: entry.body, inArchive: entry.inArchive, env })
          issues.push(...validation.errors.map((error) => ({ ...error, message: `${entry.file}: ${error.message}` })))
        }
        if (issues.length > 0) {
          throw new KbError('kb_invalid', `${issues.length} validation issue(s); the index was not written.`, {
            issues: issues.slice(0, 15).map(issueText),
          })
        }
        const written = writeIndexArtifacts(workspace, deps.config, repo.entries)
        return okOutcome('kb_reindex', `${repo.entries.length} entr${repo.entries.length === 1 ? 'y' : 'ies'} validated; rebuilt the index.`, {
          entries: repo.entries.length,
          bootstrapped,
          index: written.index,
          json: written.json,
        }, {
          details: [
            ...(bootstrapped.length === 0 ? [] : [`Created the skeleton: ${bootstrapped.join(', ')}`]),
            `Wrote ${written.index} and ${written.json}.`,
            ...repo.warnings.map(issueText).slice(0, 8),
          ],
        })
      } catch (error) {
        return failedOutcome('kb_reindex', error)
      }
    },
  })
}
