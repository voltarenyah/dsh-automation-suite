#!/usr/bin/env node
// Keep a materialised profile's cordis.patch.yml in step with the blueprint.
//
// `start-env.ps1` copies the blueprint patch only when the profile directory is
// created. Everything after that — every `- id:` row the blueprint gains, every
// persona edit — stays in the repository and never reaches the environment that
// actually runs. That is not theoretical: the `leader-tia-web` row and the whole
// HMI/auditor persona block were both written, tested, and invisible in the test
// environment until someone spliced them in by hand.
//
// A plain copy is not the answer. The materialised file is **live state**: the
// app writes its own rows into it (default model settings, the request timeout,
// UI settings). Overwriting would silently reset those.
//
// ## Why not the installer's three-way merge
//
// `merge-profile.mjs` needs three inputs: the live file, the *old* baseline, and
// the new one. Here there is no recorded old baseline, and using the current
// blueprint as both is exactly wrong: a live block that differs from the
// blueprint is then indistinguishable from "the user overrode this", so a policy
// edit in the blueprint would lose to the stale copy in the profile — the bug
// this script exists to fix. Verified by test before writing this version.
//
// ## The rule instead
//
// Per top-level block, in the blueprint's order:
//
//   - `- insert:` block            → the blueprint's, wholesale. App policy.
//   - `- id:` in both files        → if the live block's lines are a *superset*
//                                    of the blueprint's, the live one is policy
//                                    plus a setting the app layered on it, so
//                                    keep it; otherwise the blueprint wins
//                                    (the live copy is stale policy).
//   - `- id:` only in the live file → keep it. The app wrote it.
//   - `- id:` only in the blueprint  → add it.
//
// Live-only rows are appended in their original order, so a profile never
// reorders itself between syncs.
//
// Line endings are preserved from the live file (the app writes CRLF, the
// blueprint is LF) and the file is only rewritten when the *content* changes, so
// an unchanged profile keeps its timestamp and the app can tell its own writes
// from ours.
//
// Usage:
//   node scripts/sync-profile-patch.mjs --blueprint <file> --target <file> [--check]
//
// Exit codes: 0 in step (or synced), 1 --check found drift, 2 input error.

import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

import { parsePatch } from './merge-profile.mjs'

/** The line ending a text file uses, or null when it has none. */
export function detectEol(text) {
  const crlf = (text.match(/\r\n/g) ?? []).length
  const lf = (text.match(/(?<!\r)\n/g) ?? []).length
  if (crlf === 0 && lf === 0) return null
  return crlf >= lf ? '\r\n' : '\n'
}

/** Apply one line ending uniformly, so a mixed file becomes consistent. */
export function normalizeEol(text, eol) {
  const bare = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  return eol === '\n' ? bare : bare.replace(/\n/g, eol)
}

/** Content hash that ignores line endings: it answers "did anything change". */
export function contentHash(text) {
  return createHash('sha256').update(normalizeEol(text, '\n'), 'utf8').digest('hex')
}

/** The trimmed, non-empty lines of a block, as a set for superset tests. */
function lineSet(block) {
  return new Set(
    block.lines
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#')),
  )
}

/** Whether every line of `base` also appears in `candidate`. */
function isSuperset(candidate, base) {
  const have = lineSet(candidate)
  for (const line of lineSet(base)) if (!have.has(line)) return false
  return true
}

/**
 * The blank-line style a patch file separates its top-level blocks with.
 *
 * The real materialised profile uses a blank line between blocks; several small
 * fixtures do not. Re-rendering with the wrong one rewrites every line of the
 * file for no reason, which is exactly the noise this script is meant to avoid.
 */
function blockSeparator(text) {
  return /\n[ \t]*\n[ \t]*- (?:id|insert):/u.test(text) ? '\n\n' : '\n'
}

/**
 * Merge the blueprint into a materialised patch.
 *
 * @param {{ blueprint: string, target: string }} inputs - file contents.
 * @returns the merged text in the target's line ending, whether it differs, and a report.
 */
export function syncPatch(inputs) {
  const eol = detectEol(inputs.target) ?? detectEol(inputs.blueprint) ?? '\n'
  const separator = blockSeparator(inputs.target)
  const blueprint = parsePatch(inputs.blueprint)
  const live = parsePatch(inputs.target)

  const liveById = new Map()
  for (const block of live.blocks) {
    if (block.kind === 'id') liveById.set(block.id, block)
  }
  const blueprintIds = new Set(blueprint.blocks.filter((b) => b.kind === 'id').map((b) => b.id))

  const merged = []
  const kept = []
  const replaced = []
  const added = []
  const policyUpdated = []

  // `- insert:` blocks are app policy and are compared as a whole: the blueprint
  // has two of them (the preset bundle and the directory-picker pair), so they
  // are matched by position, not by searching for "the insert block".
  const liveInserts = live.blocks.filter((b) => b.kind === 'insert')
  const blueprintInserts = blueprint.blocks.filter((b) => b.kind === 'insert')
  let insertIndex = 0

  for (const block of blueprint.blocks) {
    if (block.kind === 'insert') {
      const liveInsert = liveInserts[insertIndex]
      insertIndex += 1
      const same = liveInsert !== undefined && liveInsert.lines.join('\n') === block.lines.join('\n')
      if (same) {
        merged.push(liveInsert)
      } else {
        merged.push(block)
        policyUpdated.push(`insert#${insertIndex}`)
      }
      continue
    }
    const liveBlock = liveById.get(block.id)
    if (liveBlock === undefined) {
      merged.push(block)
      added.push(block.id)
      continue
    }
    if (isSuperset(liveBlock, block)) {
      // Live = policy + something the app added on top (reasoningEffort,
      // requestTimeoutMs, ...). Keeping the live block keeps that setting.
      merged.push(liveBlock)
      kept.push(block.id)
    } else {
      // Live is missing something the blueprint has: stale policy.
      merged.push(block)
      replaced.push(block.id)
    }
  }

  // Rows the app wrote that the blueprint does not know about, in their order.
  const appendedLive = []
  for (const block of live.blocks) {
    if (block.kind !== 'id') continue
    if (blueprintIds.has(block.id)) continue
    merged.push(block)
    appendedLive.push(block.id)
  }

  const report = {
    schemaVersion: 1,
    fromBlueprint: added,
    stalePolicyReplaced: replaced,
    policyInsertUpdated: policyUpdated,
    liveOverlayKept: kept,
    appRowsKept: appendedLive,
    mergedEntries: merged.length,
  }

  // Nothing from the blueprint has to land: the live file is already in step.
  // Return it byte for byte rather than re-rendering it, so an in-step profile
  // keeps its formatting and its mtime.
  if (added.length === 0 && replaced.length === 0 && policyUpdated.length === 0) {
    return { text: inputs.target, changed: false, report }
  }

  const head = blueprint.preamble.join('\n').replace(/\s+$/u, '')
  const body = merged.map((block) => block.lines.join('\n')).join(separator)
  const text = normalizeEol(`${head}${head.length > 0 ? separator : ''}${body}\n`, eol)
  return { text, changed: contentHash(text) !== contentHash(inputs.target), report }
}

/**
 * Whether a sync would change the file.
 *
 * @param {{ blueprint: string, target: string }} inputs - file contents.
 */
export function needsSync(inputs) {
  return syncPatch(inputs).changed
}

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) throw new Error(`unexpected argument: ${token}`)
    const key = token.slice(2)
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) {
      args[key] = true
      continue
    }
    args[key] = next
    index += 1
  }
  return args
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  for (const required of ['blueprint', 'target']) {
    if (typeof args[required] !== 'string') throw new Error(`--${required} <file> is required`)
  }
  const blueprintFile = resolve(args.blueprint)
  const targetFile = resolve(args.target)
  for (const file of [blueprintFile, targetFile]) {
    if (!existsSync(file)) throw new Error(`not found: ${file}`)
  }

  const result = syncPatch({
    blueprint: readFileSync(blueprintFile, 'utf8'),
    target: readFileSync(targetFile, 'utf8'),
  })
  const report = { ...result.report, changed: result.changed, target: targetFile }

  if (args.check === true) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    process.exit(result.changed ? 1 : 0)
  }
  if (!result.changed) {
    process.stdout.write(`in step: ${targetFile}\n`)
    return
  }

  // Write beside the target and rename: a crash must not leave a half file the
  // app would fail to parse on the next start.
  const staged = join(dirname(targetFile), '.cordis.patch.yml.sync-tmp')
  writeFileSync(staged, result.text, 'utf8')
  renameSync(staged, targetFile)
  process.stdout.write(
    `synced ${targetFile}: fromBlueprint=[${report.fromBlueprint.join(', ')}] ` +
      `stalePolicyReplaced=[${report.stalePolicyReplaced.join(', ')}] ` +
      `appRowsKept=[${report.appRowsKept.join(', ')}]\n`,
  )
}

function samePath(left, right) {
  const a = process.platform === 'win32' ? left.toLowerCase() : left
  const b = process.platform === 'win32' ? right.toLowerCase() : right
  return a === b
}

if (process.argv[1]) {
  try {
    const entry = realpathSync(resolve(process.argv[1]))
    const self = realpathSync(fileURLToPath(import.meta.url))
    if (samePath(entry, self)) main()
  } catch (error) {
    process.stderr.write(`sync-profile-patch: ${error.message}\n`)
    process.exit(2)
  }
}
