/**
 * The live-page check, against a fake CPU that behaves the way the real one did.
 *
 * The fixtures are the measured responses from the 2026-12-01 session, reduced to their
 * distinguishing features:
 *
 *   - `/FormLogin` answers **400** unless the request carries a `Referer` — the quirk that made the
 *     first implementation call a working login a credential failure;
 *   - a page fetch **without** a session, and any miss at all, returns the 451-byte redirect stub
 *     with status 200, so status alone proves nothing;
 *   - `/api/jsonrpc` answers only on https;
 *   - a served page has the tags replaced in place, and a `WString` containing a quote comes back
 *     as `&#x27;`.
 *
 * Everything runs against a local `http`/`https` server, so the suite needs no PLC and no network.
 */

import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'

import { checkLivePage, decodeEntities, pageUrlOf } from '../lib/web/live-check.js'

/** The redirect stub the CPU returns when a user page is not available. */
const STUB = `\n<html> <head>\n <meta http-equiv='content-type' content='text/html; charset=UTF-8'>
 <meta http-equiv='refresh' content='0; URL=../../Portal/Portal.mwsl?PriNav=Awp'>
 </head>\n <body>\n <p><a href='../../Portal/Portal.mwsl?PriNav=Awp'>Click here</a></p>\n </body\n</html>`

/** A served page carrying five substituted values, entities included. */
const SERVED = `<!DOCTYPE html><html><body>
<table>
  <tr><th>a</th><td class="value">&#x27;&#x27;</td></tr>
  <tr><th>b</th><td class="value">&#x27;&#x27;</td></tr>
  <tr><th>c</th><td class="value">0</td></tr>
  <tr><th>d</th><td class="value">0</td></tr>
  <tr><th>e</th><td class="value">3</td></tr>
</table></body></html>`

/** A page whose AWP commands were never compiled, so `:=` reaches the browser verbatim. */
const UNCOMPILED = `<!DOCTYPE html><html><body><td>:="DB".Tag:</td></body></html>`

const TAGS = ['"DB".A', '"DB".B', '"DB".C', '"DB".D', '"DB".E']
const CREDENTIALS = { user: 'admin', password: 'admin' }

/**
 * Starts a CPU stand-in.
 *
 * @param options - how the stand-in should misbehave; every field defaults to correct behaviour.
 */
async function fakeCpu(options = {}) {
  const behaviour = {
    requireReferer: options.requireReferer ?? true,
    acceptLogin: options.acceptLogin ?? true,
    pageStatus: options.pageStatus ?? 200,
    pageBody: options.pageBody ?? SERVED,
    serve: options.serve ?? true,
    ...options,
  }

  const server = createServer((req, res) => {
    const url = req.url ?? '/'

    if (url.startsWith('/Portal/Portal.mwsl')) {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<html>portal</html>')
      return
    }

    if (url === '/FormLogin') {
      // Measured: the CPU rejects a bare POST with 400 and no body.
      if (behaviour.requireReferer && req.headers.referer === undefined) {
        res.writeHead(400, { 'content-type': 'text/html' })
        res.end('')
        return
      }
      let body = ''
      req.on('data', (chunk) => {
        body += chunk
      })
      req.on('end', () => {
        const params = new URLSearchParams(body)
        const ok = behaviour.acceptLogin && params.get('Login') === 'admin' && params.get('Password') === 'admin'
        if (!ok) {
          res.writeHead(200, { 'content-type': 'text/html' })
          res.end('<html>login form again</html>')
          return
        }
        res.writeHead(302, {
          'set-cookie': 'siemens_ad_session=fake-session; path=/; SameSite=lax; HttpOnly',
          location: '/Portal/Portal.mwsl',
        })
        res.end('')
      })
      return
    }

    if (url.startsWith('/awp/') || /^\/[^/]+\.html?$/u.test(url)) {
      const authorised = (req.headers.cookie ?? '').includes('siemens_ad_session=fake-session')
      if (!behaviour.serve || !authorised) {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(STUB)
        return
      }
      res.writeHead(behaviour.pageStatus, { 'content-type': 'text/html; charset=utf-8' })
      res.end(behaviour.pageBody)
      return
    }

    res.writeHead(404, { 'content-type': 'text/html' })
    res.end('404 NOT FOUND')
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    host: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

test('a working CPU is reported as served, with every value decoded', async () => {
  const cpu = await fakeCpu()
  try {
    const report = await checkLivePage(
      { host: cpu.host, application: 'pei-alarm', page: 'index.html', credentials: CREDENTIALS },
      TAGS,
    )
    assert.equal(report.verdict, 'served')
    assert.equal(report.ok, true)
    assert.equal(report.status, 200)
    assert.equal(report.values?.length, 5, 'every tag position must be read back')
    // `&#x27;&#x27;` is what an empty WString renders as; reporting the entity would look like garbage.
    assert.equal(report.values?.[0].value, "''")
    assert.equal(report.values?.[4].value, '3')
    assert.match(report.url, /\/awp\/pei-alarm\/index\.html$/u)
  } finally {
    await cpu.close()
  }
})

test('the login carries a Referer, without which the CPU answers 400', async () => {
  // The regression this pins: the first implementation omitted the header, the CPU answered 400,
  // and the tool blamed the credentials for a login that was never attempted properly.
  const cpu = await fakeCpu({ requireReferer: true })
  try {
    const report = await checkLivePage(
      { host: cpu.host, application: 'pei-alarm', page: 'index.html', credentials: CREDENTIALS },
      TAGS,
    )
    assert.notEqual(report.verdict, 'login_failed', 'a 400 from a missing Referer is not a credential failure')
    assert.equal(report.verdict, 'served')
  } finally {
    await cpu.close()
  }
})

test('wrong credentials are reported as a login failure, not as a missing page', async () => {
  const cpu = await fakeCpu({ acceptLogin: false })
  try {
    const report = await checkLivePage(
      { host: cpu.host, application: 'pei-alarm', page: 'index.html', credentials: { user: 'admin', password: 'nope' } },
      TAGS,
    )
    assert.equal(report.verdict, 'login_failed')
    assert.equal(report.ok, false)
    assert.match(report.summary, /admin/u)
  } finally {
    await cpu.close()
  }
})

test('the redirect stub is evidence, not a success, because a 200 proves nothing', async () => {
  // The trap: an unauthenticated request for a real page, a missing page and a missing application
  // all answer 200 with this stub. Only the logged-in fetch distinguishes them.
  const cpu = await fakeCpu({ serve: false })
  try {
    const report = await checkLivePage(
      { host: cpu.host, application: 'pei-alarm', page: 'index.html', credentials: CREDENTIALS },
      TAGS,
    )
    assert.equal(report.verdict, 'redirected_to_login')
    assert.equal(report.ok, false)
    assert.match(report.summary, /user-defined web pages|application name/u, 'the summary must name both causes')
  } finally {
    await cpu.close()
  }
})

test('a 404 means the blocks were never downloaded or the URL is wrong', async () => {
  const cpu = await fakeCpu({ pageStatus: 404, pageBody: '404 NOT FOUND' })
  try {
    const report = await checkLivePage(
      { host: cpu.host, application: 'pei-alarm', page: 'index.html', credentials: CREDENTIALS },
      TAGS,
    )
    assert.equal(report.verdict, 'not_found')
    assert.equal(report.status, 404)
    assert.match(report.summary, /never generated|never downloaded|application name/u)
  } finally {
    await cpu.close()
  }
})

test('surviving ":=" is a substitution failure, not a served page', async () => {
  const cpu = await fakeCpu({ pageBody: UNCOMPILED })
  try {
    const report = await checkLivePage(
      { host: cpu.host, application: 'pei-alarm', page: 'index.html', credentials: CREDENTIALS },
      [],
    )
    assert.equal(report.verdict, 'substitution_failed')
    assert.equal(report.ok, false)
    assert.equal(report.unsubstituted, 1)
    assert.match(report.summary, /Files with dynamic content|downloaded/u)
  } finally {
    await cpu.close()
  }
})

test('an unreachable host is its own verdict rather than a stack trace', async () => {
  const report = await checkLivePage(
    {
      // Port 1 on loopback: nothing listens, and the failure is immediate on every platform.
      host: 'http://127.0.0.1:1',
      application: 'pei-alarm',
      page: 'index.html',
      credentials: CREDENTIALS,
      timeoutMs: 2000,
    },
    [],
  )
  assert.equal(report.verdict, 'unreachable')
  assert.equal(report.ok, false)
})

test('the URL is built from the application name, and omitted when it is empty', () => {
  assert.equal(
    pageUrlOf('192.168.1.1', 'pei-alarm', 'index.html'),
    'https://192.168.1.1/awp/pei-alarm/index.html',
    'a bare host gets https, because the API only answers there',
  )
  assert.equal(
    pageUrlOf('192.168.1.1', '', 'index.html'),
    'https://192.168.1.1/index.html',
    'with no application name the page sits at the root',
  )
  assert.equal(pageUrlOf('http://10.0.0.5/', '/app/', '/page.html'), 'http://10.0.0.5/awp/app/page.html')
})

test('an empty WString value is called out as possibly unresolved', async () => {
  const cpu = await fakeCpu()
  try {
    const report = await checkLivePage(
      { host: cpu.host, application: 'pei-alarm', page: 'index.html', credentials: CREDENTIALS },
      TAGS,
    )
    assert.equal(report.ok, true, 'an empty string is not a failure: the tag may genuinely be empty')
    assert.ok(
      report.notes.some((note) => /rendered as ''/u.test(note)),
      'but it must be flagged, because an unresolved tag and an unwritten string look alike',
    )
  } finally {
    await cpu.close()
  }
})

test('a value that came back completely blank is flagged as its own case', async () => {
  // Distinct from `''`: nothing at all is what an unresolvable tag produces, which is the one
  // failure the CPU never reports.
  const cpu = await fakeCpu({ pageBody: '<html><body><td></td><td>7</td></body></html>' })
  try {
    const report = await checkLivePage(
      { host: cpu.host, application: 'pei-alarm', page: 'index.html', credentials: CREDENTIALS },
      ['"DB".A', '"DB".B'],
    )
    assert.equal(report.ok, true)
    assert.ok(
      report.notes.some((note) => /completely empty/u.test(note)),
      'a blank cell must be distinguished from an empty string',
    )
  } finally {
    await cpu.close()
  }
})

test('character references are decoded, and only the ones the CPU emits', () => {
  assert.equal(decodeEntities('&#x27;&#x27;'), "''")
  assert.equal(decodeEntities('&#65;&#x42;'), 'AB')
  assert.equal(decodeEntities('a &amp; b &lt;c&gt;'), 'a & b <c>')
  assert.equal(decodeEntities('&nbsp;'), '&nbsp;', 'anything not recognised is left alone, not guessed at')
  assert.equal(decodeEntities('plain'), 'plain')
  assert.equal(decodeEntities('&#x110000;'), '&#x110000;', 'an out-of-range code point must not throw')
})

test('a page with no expected tags still reports substitution success', async () => {
  const cpu = await fakeCpu()
  try {
    const report = await checkLivePage(
      { host: cpu.host, application: 'pei-alarm', page: 'index.html', credentials: CREDENTIALS },
      [],
    )
    assert.equal(report.verdict, 'served')
    assert.deepEqual(report.values, [], 'with no source page there is nothing to pair up')
  } finally {
    await cpu.close()
  }
})
