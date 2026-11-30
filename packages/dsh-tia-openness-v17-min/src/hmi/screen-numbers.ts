/**
 * Screen-number allocation for classic HMI (L2 precondition §2.4).
 *
 * <b>Why this is a separate decision.</b> Deriving a new screen means writing a `<Number>`
 * into it, and TIA refuses the whole screen when two screens share one. The number is not
 * readable from the object model (`Screen.GetAttribute("Number")` throws) and is absent from
 * an `ExportOptions.None` export, so the only trustworthy source is the export manifest of
 * `hmi_export`, which fills `screenNumber` from a `WithDefaults` probe.
 *
 * <b>What was measured</b> (2026-11-30, `SWT2_PEI_1026_Night`, 147 screens):
 *
 * - every screen has a number: 147 of 147, all distinct, range 1 … 23230;
 * - <b>only screens carry one.</b> A `WithDefaults` export of all 114 pop-ups contains no
 *   `<Number>` element at all (the only "Number" substring in a pop-up is a control's
 *   `BitNumber`); templates and slide-ins have none either. So "take max + 1" is defined
 *   over the screens family and nothing else;
 * - 23,083 numbers below the maximum are unused, so a gap is nearly always available — but
 *   the gaps are not free: the project's own scheme is visible below.
 *
 * <b>What the scheme actually is.</b> Screen numbers are grouped in units of 1000 by plant
 * area (`11000`-`13230` for cavity A, `21000`-`23230` for cavity B, `1x500` for the tool
 * screens of each cav), but the grouping is <b>not</b> a function of the screen folder:
 * `01_Common Part/` alone spans 2 … 10000, and cavity A's `Main_Cav_A` band (11000…13230)
 * overlaps cavity B's `Main_Cav_B` band (13223…23230). An allocator that inferred a band
 * from the folder would therefore collide on the first new screen. This module does not
 * infer bands; it offers them as a hint and always verifies against the full in-use set.
 */

/**
 * The number every derived screen gets when the caller does not say otherwise.
 *
 * `max + 1` is the only rule that is safe without knowing the project's conventions: it can
 * never collide, never lands in a band another area is using, and is trivially reviewable in
 * a diff. Callers who want a specific slot pass `preferred`.
 */
export type ScreenNumberStrategy = 'max_plus_one' | 'preferred' | 'gap_in_band'

/** One screen as far as number allocation is concerned. */
export interface AllocatedScreenRef {
  /** The screen's declared `<Name>`, for messages. */
  name: string
  /** The folder path the screen lives in, `''` at the root. */
  folder?: string
  /** The number it already has, when known. */
  number?: number | null
}

/** What the allocator decided, with the reasoning attached. */
export interface ScreenNumberAllocation {
  /** The number to write. */
  number: number
  /** Which rule produced it. */
  strategy: ScreenNumberStrategy
  /** Numbers already in use, sorted ascending. */
  inUse: readonly number[]
  /** The gap or the maximum the number was derived from. */
  basis: { highest: number | null; lowest: number | null; count: number }
  /** One sentence naming the rule and the reason, for the tool result. */
  reason: string
}

/** The outcome of checking a set of screens before allocating. */
export interface ScreenNumberSurvey {
  /** Screens that carry a number. */
  numbered: number
  /** Screens that carry none — always zero for the screens family on a healthy export. */
  unnumbered: number
  /** Numbers in use, ascending, distinct. */
  inUse: readonly number[]
  /** `number → screen names` for every number claimed more than once. */
  duplicates: Record<number, string[]>
  lowest: number | null
  highest: number | null
  /** Unused numbers between `lowest` and `highest`. */
  freeBelowHighest: number
  /** Numbers claimed by a non-screen family, which TIA does not allow. */
  nonScreenClaims: string[]
  /** Names that look like they were copied (same base name plus a suffix) — advisory only. */
  summary: string
}

/** Knobs for {@link allocateScreenNumber}. */
export interface AllocateOptions {
  /** `max_plus_one` (default) or an explicit number. */
  strategy?: ScreenNumberStrategy
  /** The number to use with `strategy: 'preferred'`; rejected when already taken. */
  preferred?: number
  /** Restrict a `gap_in_band` search to `[bandStart, bandStart + bandSize)`. */
  bandStart?: number
  bandSize?: number
}

/**
 * Reads the numbers already in use out of screen references.
 *
 * `family` is checked because the measurement above says a non-screen family claiming a
 * number is a defect, not a legitimate input: silently accepting it would let the allocator
 * pick a number TIA will reject at import.
 */
export function surveyScreenNumbers(
  screens: readonly AllocatedScreenRef[],
  options: { nonScreen?: readonly AllocatedScreenRef[] } = {},
): ScreenNumberSurvey {
  const byNumber = new Map<number, string[]>()
  let numbered = 0
  let unnumbered = 0
  for (const screen of screens) {
    if (screen.number === undefined || screen.number === null) {
      unnumbered += 1
      continue
    }
    numbered += 1
    const names = byNumber.get(screen.number)
    if (names === undefined) byNumber.set(screen.number, [screen.name])
    else names.push(screen.name)
  }

  const inUse = [...byNumber.keys()].sort((left, right) => left - right)
  const duplicates: Record<number, string[]> = {}
  for (const [number, names] of byNumber) {
    if (names.length > 1) duplicates[number] = names
  }
  const lowest = inUse.length === 0 ? null : inUse[0]!
  const highest = inUse.length === 0 ? null : inUse[inUse.length - 1]!
  const freeBelowHighest = lowest === null || highest === null ? 0 : highest - lowest + 1 - inUse.length

  const nonScreenClaims: string[] = []
  for (const screen of options.nonScreen ?? []) {
    if (screen.number !== undefined && screen.number !== null) {
      nonScreenClaims.push(`${screen.name} (${screen.number})`)
    }
  }

  const duplicateCount = Object.keys(duplicates).length
  const parts = [
    `${numbered} numbered screen(s)${unnumbered > 0 ? `, ${unnumbered} without a number` : ''}`,
    lowest === null ? 'no numbers in use' : `range ${lowest}…${highest}`,
    `${freeBelowHighest} unused below the maximum`,
  ]
  if (duplicateCount > 0) parts.push(`${duplicateCount} DUPLICATE number(s)`)
  if (nonScreenClaims.length > 0) parts.push(`${nonScreenClaims.length} non-screen object(s) claiming a number`)
  return {
    numbered,
    unnumbered,
    inUse,
    duplicates,
    lowest,
    highest,
    freeBelowHighest,
    nonScreenClaims,
    summary: `${parts.join('; ')}.`,
  }
}

/**
 * Picks a `<Number>` that no screen in `survey` uses.
 *
 * Refuses rather than guesses in the three cases that would put TIA in a position to reject
 * the import: a `preferred` number already taken, a `preferred` number that is not a
 * positive integer, and a `gap_in_band` search over a band with no free slot.
 */
export function allocateScreenNumber(survey: ScreenNumberSurvey, options: AllocateOptions = {}): ScreenNumberAllocation {
  const strategy = options.strategy ?? 'max_plus_one'
  const inUse = survey.inUse
  const taken = new Set(inUse)
  const basis = { highest: survey.highest, lowest: survey.lowest, count: inUse.length }

  if (strategy === 'preferred') {
    const preferred = options.preferred
    if (preferred === undefined) {
      throw new Error('strategy "preferred" needs an explicit number')
    }
    if (!Number.isInteger(preferred) || preferred < 1) {
      throw new Error(`screen number ${preferred} is not a positive integer`)
    }
    if (taken.has(preferred)) {
      const owners = survey.duplicates[preferred] ?? []
      throw new Error(
        `screen number ${preferred} is already used${owners.length === 0 ? '' : ` by ${owners.join(', ')}`}; ` +
          'pick a free one or omit the preferred number to get max + 1',
      )
    }
    return {
      number: preferred,
      strategy,
      inUse,
      basis,
      reason: `Allocated ${preferred} as requested; it is free (highest in use is ${survey.highest ?? 'none'}).`,
    }
  }

  if (strategy === 'gap_in_band') {
    const start = options.bandStart
    const size = options.bandSize ?? 1000
    if (start === undefined) {
      throw new Error('strategy "gap_in_band" needs bandStart')
    }
    for (let candidate = start; candidate < start + size; candidate += 1) {
      if (!taken.has(candidate)) {
        return {
          number: candidate,
          strategy,
          inUse,
          basis,
          reason:
            `Allocated ${candidate}, the first free number in the band ${start}…${start + size - 1}. ` +
            'Verified against every number in use, not against the band alone.',
        }
      }
    }
    throw new Error(`the band ${start}…${start + size - 1} has no free screen number`)
  }

  const number = (survey.highest ?? 0) + 1
  return {
    number,
    strategy: 'max_plus_one',
    inUse,
    basis,
    reason:
      survey.highest === null
        ? 'Allocated 1: no screen in the project has a number yet.'
        : `Allocated ${number} = highest in use (${survey.highest}) + 1. This is the default because the ` +
          "project's numbering is grouped by plant area but not derivable from the screen folder " +
          '(measured: 01_Common Part/ spans 2…10000, and cavity A and B bands overlap at 13223).',
  }
}

/**
 * Verifies that a candidate number is still free, for use immediately before an import.
 *
 * Allocation happens minutes before the import and the export can be stale, so the last word
 * belongs to a fresh read — the same shape as `hmi_validate`'s `screen_number` check, but for
 * one number instead of a whole batch.
 */
export function assertScreenNumberFree(
  number: number,
  survey: ScreenNumberSurvey,
  screens: readonly AllocatedScreenRef[] = [],
): { ok: boolean; reason: string } {
  if (!Number.isInteger(number) || number < 1) {
    return { ok: false, reason: `screen number ${number} is not a positive integer` }
  }
  if (survey.inUse.includes(number)) {
    const owners = screens.filter((screen) => screen.number === number).map((screen) => screen.name)
    return {
      ok: false,
      reason:
        `screen number ${number} is already in use` +
        (owners.length === 0 ? '' : ` by ${owners.join(', ')}`) +
        '; re-export the project and allocate again',
    }
  }
  return { ok: true, reason: `screen number ${number} is free` }
}
