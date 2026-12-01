/**
 * Proves a generated page is actually being served, by asking the CPU.
 *
 * Why this exists. Every page-side check in this module answers "would the CPU accept this".
 * None of them answers "is the CPU serving it", and on the live PLC those turned out to be
 * different questions with different failure modes:
 *
 *   - `/awp/<app>/<page>` answered **HTTP 200 with a 451-byte redirect** when the page did not
 *     exist or the caller was not authorised. A 200 is not evidence of anything;
 *   - the same URL answered the real 1661-byte page once a session cookie was present;
 *   - a nonexistent application name answered the identical redirect while anonymous, and
 *     returned a proper 404 once logged in.
 *
 * So the only honest check is: log in, fetch, and look at what came back. This module does that
 * with `node:http`/`node:https` — no dependency, no browser, no controller.
 *
 * **HTTPS only for the API, both for pages.** Measured: `/api/jsonrpc` over http returns 400 with
 * an empty body, while `WebserverHttpsOnly=false` still lets pages be fetched over http. The
 * login below therefore goes through the portal's `FormLogin` form over https, which yields the
 * `siemens_ad_session` cookie the page fetch reuses.
 *
 * @module @automation-suite/tia-openness-v17/web/live-check
 */

import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'

/** Credentials for the CPU's web server. */
export interface LiveCredentials {
  readonly user: string
  readonly password: string
}

/** What the live check is asked to fetch. */
export interface LiveTarget {
  /** PLC address. An `https://` prefix is accepted and stripped. */
  readonly host: string
  /** Application name set in the CPU properties; `''` when the fields are empty. */
  readonly application?: string
  /** Page file name, e.g. `index.html`. */
  readonly page: string
  /** Credentials; the portal form wants a user that exists on the CPU. */
  readonly credentials: LiveCredentials
  /** Milliseconds before a single request is abandoned (default 20000). */
  readonly timeoutMs?: number
}

/** One HTTP exchange, reduced to what the judgement needs. */
interface Exchange {
  readonly status: number
  readonly body: string
  readonly headers: Record<string, string | string[] | undefined>
}

/** What the body turned out to be. */
export type LiveVerdict =
  | 'served'
  | 'redirected_to_login'
  | 'not_found'
  | 'login_failed'
  | 'unreachable'
  | 'substitution_failed'

/** A tag position found in the served page. */
export interface ServedValue {
  /** The AWP tag or command the page asked for, as it was written in the source. */
  readonly tag: string
  /** What the CPU put in its place. `''` means the tag resolved to an empty string. */
  readonly value: string
}

/** The outcome of one live check. */
export interface LiveReport {
  /** True only when the page was served and every substitution looked resolved. */
  readonly ok: boolean
  /** Why, in the vocabulary above. */
  readonly verdict: LiveVerdict
  /** The absolute URL that was fetched, for the log and for a human to retry by hand. */
  readonly url: string
  /** HTTP status of the page request, when one was made. */
  readonly status?: number
  /** Bytes received. */
  readonly bytes?: number
  /** One sentence a human can act on. */
  readonly summary: string
  /** The values the page showed, when the page was served. */
  readonly values?: readonly ServedValue[]
  /** How many `:=` sequences survived into the response, i.e. were not substituted. */
  readonly unsubstituted?: number
  /** Things worth knowing that are not failures. */
  readonly notes: readonly string[]
}

/** The size of the redirect stub the CPU returns when a user page is not available. */
const REDIRECT_STUB_MAX = 800

/** The marker every redirect stub the CPU writes carries. */
const REDIRECT_MARKER = 'Portal.mwsl'

/**
 * Performs one HTTP(S) request and reads the whole body.
 *
 * `rejectUnauthorized: false` is deliberate and scoped: the CPU's certificate is self-signed
 * unless the project uses a CA, and refusing it would make the check unable to say anything on
 * a perfectly working installation. The check never sends credentials over a connection it has
 * not decided to make, and it only ever talks to the host the caller named.
 */
function fetchOnce(
  url: string,
  options: { method?: string; body?: string; headers?: Record<string, string>; timeoutMs: number },
): Promise<Exchange> {
  const isHttps = url.startsWith('https://')
  const doRequest = isHttps ? httpsRequest : httpRequest
  return new Promise<Exchange>((resolve, reject) => {
    const req = doRequest(
      url,
      {
        method: options.method ?? 'GET',
        headers: options.headers ?? {},
        ...(isHttps ? { rejectUnauthorized: false } : {}),
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            headers: res.headers,
          })
        })
      },
    )
    req.setTimeout(options.timeoutMs, () => {
      req.destroy(new Error(`request timed out after ${options.timeoutMs} ms`))
    })
    req.on('error', reject)
    if (options.body !== undefined) req.write(options.body)
    req.end()
  })
}

/** Extracts `name=value` from a `Set-Cookie` header, or `''` when absent. */
function sessionCookie(headers: Record<string, string | string[] | undefined>): string {
  const raw = headers['set-cookie']
  const list = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]
  for (const entry of list) {
    for (const pair of entry.split(';')) {
      const trimmed = pair.trim()
      if (trimmed.toLowerCase().startsWith('siemens_ad_session=')) return trimmed
    }
  }
  return ''
}

/** True when the body is the CPU's "your page is not here" redirect stub. */
function isRedirectStub(body: string): boolean {
  return body.length <= REDIRECT_STUB_MAX && body.includes(REDIRECT_MARKER)
}

/**
 * Decodes the character references the CPU's substitution leaves behind.
 *
 * A `WString` value that contains a quote comes back as `&#x27;` — the CPU escapes what it
 * substitutes rather than trusting the surrounding markup. Reporting the raw entity would make an
 * empty string look like garbage, so the handful of references the CPU actually emits are decoded.
 * Only numeric references and the five XML entities are handled: anything else is left alone
 * rather than guessed at.
 */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/gu, (whole, body: string) => {
    if (body === 'amp') return '&'
    if (body === 'lt') return '<'
    if (body === 'gt') return '>'
    if (body === 'quot') return '"'
    if (body === 'apos') return "'"
    const code = body.startsWith('#x') || body.startsWith('#X')
      ? Number.parseInt(body.slice(2), 16)
      : Number.parseInt(body.slice(1), 10)
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return whole
    try {
      return String.fromCodePoint(code)
    } catch {
      return whole
    }
  })
}

/**
 * Pulls the served value for every read tag the page asked for.
 *
 * The CPU replaces `:="DB".Member:` with the value in place, so the pairing has to come from the
 * page source rather than from the response: the response no longer contains the tag. This is why
 * the caller passes `expectedTags` — the tags the source page declared — and the response is
 * scanned for the surrounding cells instead.
 *
 * The extraction walks `>…</td>` because the pages this suite generates put every value in a cell
 * of its own. A page the caller wrote by hand may not, in which case the values list is shorter
 * than the tag list and the caller sees `expectedTags` alongside it to notice.
 *
 * @param body - the served page.
 * @param expectedTags - tags taken from the page source, in document order.
 */
function readValues(body: string, expectedTags: readonly string[]): ServedValue[] {
  const values: ServedValue[] = []
  if (expectedTags.length === 0) return values

  const cells = [...body.matchAll(/>([^<>]*)<\/td>/gu)].map((match) => decodeEntities(match[1] ?? '').trim())
  for (let index = 0; index < expectedTags.length && index < cells.length; index++) {
    values.push({ tag: expectedTags[index] as string, value: cells[index] as string })
  }
  return values
}

/** Counts the `:=` sequences that survived, which means the CPU did not substitute them. */
function countUnsubstituted(body: string): number {
  const matches = body.match(/:=/gu)
  return matches === null ? 0 : matches.length
}

/** Normalises a host into a base URL. */
function baseUrlOf(host: string): string {
  const trimmed = host.trim().replace(/\/+$/u, '')
  if (/^https?:\/\//iu.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

/** Builds the page URL for an application name and page file. */
export function pageUrlOf(host: string, application: string, page: string): string {
  const base = baseUrlOf(host)
  const app = application.trim().replace(/^\/+|\/+$/gu, '')
  const file = page.trim().replace(/^\/+/u, '')
  return app.length > 0 ? `${base}/awp/${encodeURIComponent(app)}/${file}` : `${base}/${file}`
}

/**
 * Logs in, fetches the page, and judges what came back.
 *
 * The sequence is the one that worked against the live PLC:
 *   1. `GET` the portal page to let the CPU hand out a session cookie;
 *   2. `POST` the credentials to `/FormLogin` with that cookie;
 *   3. `GET` the page with the authenticated cookie.
 *
 * Step 1 is not optional: posting straight to `/FormLogin` without a prior session returned
 * `400 BAD REQUEST` on the reference CPU.
 *
 * @param target - host, application, page and credentials.
 * @param expectedTags - tags from the page source, used to pair up the substituted values.
 * @returns the verdict, the values when served, and notes explaining anything surprising.
 */
export async function checkLivePage(
  target: LiveTarget,
  expectedTags: readonly string[] = [],
): Promise<LiveReport> {
  const timeoutMs = target.timeoutMs ?? 20000
  const base = baseUrlOf(target.host)
  const pageUrl = pageUrlOf(target.host, target.application ?? '', target.page)
  const notes: string[] = []

  // The API endpoint only answers on https (measured), so the login goes there even when the
  // pages themselves are reachable over http.
  const portalUrl = `${base}/Portal/Portal.mwsl`
  const loginUrl = `${base}/FormLogin`

  let portal: Exchange
  try {
    portal = await fetchOnce(portalUrl, { timeoutMs })
  } catch (error) {
    return {
      ok: false,
      verdict: 'unreachable',
      url: pageUrl,
      summary: `The CPU at ${base} did not answer: ${(error as Error).message}`,
      notes,
    }
  }

  const firstCookie = sessionCookie(portal.headers)
  if (firstCookie.length === 0) {
    notes.push(
      'The portal page handed out no session cookie; the CPU issues one with the login response instead (measured).',
    )
  }

  const form = new URLSearchParams({
    Redirection: '',
    Login: target.credentials.user,
    Password: target.credentials.password,
  }).toString()

  let login: Exchange
  try {
    login = await fetchOnce(loginUrl, {
      method: 'POST',
      body: form,
      timeoutMs,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': String(Buffer.byteLength(form)),
        // The CPU answers 400 without this. Measured on the reference PLC: the same POST with and
        // without a Referer differs only in this header, and only the one carrying it is accepted.
        Referer: portalUrl,
        ...(firstCookie.length > 0 ? { Cookie: firstCookie } : {}),
      },
    })
  } catch (error) {
    return {
      ok: false,
      verdict: 'unreachable',
      url: pageUrl,
      summary: `The login request to ${loginUrl} failed: ${(error as Error).message}`,
      notes,
    }
  }

  // The CPU answers a successful form login with 302 to the portal; a rejected one comes back
  // as 200 with the login form again, so the cookie is the reliable signal.
  const authCookie = sessionCookie(login.headers) || firstCookie
  const loggedIn = login.status === 302 || login.status === 303 || sessionCookie(login.headers).length > 0
  if (!loggedIn) {
    return {
      ok: false,
      verdict: 'login_failed',
      url: pageUrl,
      status: login.status,
      summary:
        `The CPU rejected the credentials for "${target.credentials.user}" (status ${login.status}). ` +
        'A rejected form login comes back as the login page, not as an error status.',
      notes,
    }
  }

  let page: Exchange
  try {
    page = await fetchOnce(pageUrl, {
      timeoutMs,
      headers: authCookie.length > 0 ? { Cookie: authCookie } : {},
    })
  } catch (error) {
    return {
      ok: false,
      verdict: 'unreachable',
      url: pageUrl,
      summary: `The page request to ${pageUrl} failed: ${(error as Error).message}`,
      notes,
    }
  }

  const bytes = Buffer.byteLength(page.body, 'utf8')

  if (page.status === 404) {
    return {
      ok: false,
      verdict: 'not_found',
      url: pageUrl,
      status: page.status,
      bytes,
      summary:
        `HTTP 404 for ${pageUrl}. Either the blocks were never generated, never downloaded, or the ` +
        'application name / page name in the URL does not match the CPU properties.',
      notes,
    }
  }

  if (isRedirectStub(page.body)) {
    // The important subtlety: without a session this is what a *working* page also returns, so an
    // anonymous fetch proves nothing either way. This check logs in first, which is why a stub
    // here is evidence rather than noise.
    return {
      ok: false,
      verdict: 'redirected_to_login',
      url: pageUrl,
      status: page.status,
      bytes,
      summary:
        'The CPU answered with its "no user page here" redirect stub even though the request was ' +
        'authenticated. Two causes look identical from outside: the page name or application name does ' +
        'not match the CPU properties, or the logged-in user lacks the "open user-defined web pages" ' +
        'authorization. Check the URL against the properties first, then the user role.',
      notes,
    }
  }

  const unsubstituted = countUnsubstituted(page.body)
  const values = readValues(page.body, expectedTags)

  if (unsubstituted > 0) {
    return {
      ok: false,
      verdict: 'substitution_failed',
      url: pageUrl,
      status: page.status,
      bytes,
      unsubstituted,
      values,
      summary:
        `The page was served but ${unsubstituted} ":=" sequence(s) survived, so the CPU did not compile ` +
        'its AWP commands. Add the page extension to "Files with dynamic content", or the Web DB was ' +
        'not downloaded.',
      notes,
    }
  }

  // An `WString` that holds nothing renders as `''` — the two quote characters are the value, not
  // emptiness. A tag the CPU could not resolve renders as nothing at all. Both look "blank" to a
  // reader, and both are worth naming, so the note covers the two shapes separately.
  const emptyStrings = values.filter((entry) => entry.value === "''" || entry.value === '""').length
  const blankValues = values.filter((entry) => entry.value.length === 0).length
  if (blankValues > 0) {
    notes.push(
      `${blankValues} tag position(s) came back completely empty. That is what a tag the CPU could not ` +
        'resolve looks like, so compare against the PLC value in TIA Portal before trusting the page.',
    )
  }
  if (emptyStrings > 0) {
    notes.push(
      `${emptyStrings} string tag(s) rendered as '' — an empty WString does that, and so does a tag that ` +
        'was resolved but never written to. Check the PLC value in TIA Portal if it should carry text.',
    )
  }

  return {
    ok: true,
    verdict: 'served',
    url: pageUrl,
    status: page.status,
    bytes,
    values,
    unsubstituted: 0,
    summary:
      `The CPU served ${pageUrl} (${bytes} bytes) and substituted every AWP command` +
      (values.length > 0 ? `; ${values.length} tag position(s) read back.` : '.'),
    notes,
  }
}
