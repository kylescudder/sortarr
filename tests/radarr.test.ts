import { afterAll, afterEach, expect, test } from 'bun:test'
import { createServer } from 'node:net'
import { ApiError, library, poster, respond } from '../server/radarr'

// A loopback stand-in for Radarr, so each failure Radarr can produce is met
// with the message Sortarr shows for it. Nothing real is contacted.
const key = 'unit-radarr-key'
let reply: (pathname: string) => Response = () => Response.json([])
const radarr = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    if (request.headers.get('X-Api-Key') !== key)
      return new Response(null, { status: 401 })
    return reply(new URL(request.url).pathname)
  }
})
const saved = {
  url: process.env.RADARR_URL,
  key: process.env.RADARR_API_KEY
}
function restore(name: 'RADARR_URL' | 'RADARR_API_KEY', value?: string) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}
function resetStub() {
  process.env.RADARR_URL = `http://127.0.0.1:${radarr.port}/radarr`
  process.env.RADARR_API_KEY = key
  reply = () => Response.json([])
}
resetStub()
afterEach(resetStub)
afterAll(async () => {
  restore('RADARR_URL', saved.url)
  restore('RADARR_API_KEY', saved.key)
  await radarr.stop(true)
})
const failure = (action: () => Promise<unknown>) =>
  action().then(
    () => {
      throw new Error('expected Radarr to fail')
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(ApiError)
      expect((error as ApiError).message).not.toContain(key)
      return error as ApiError
    }
  )

const closedPort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })

test('lists only missing films and treats unknown or non-positive runtimes as unknown', async () => {
  reply = (pathname) =>
    pathname.endsWith('/tag')
      ? Response.json([{ id: 1, label: 'Shorts' }])
      : Response.json(
          [
            { id: 1, title: 'Got', year: 1, runtime: 5, hasFile: true },
            { id: 2, title: 'Zero', year: 1, runtime: 0, hasFile: false },
            { id: 3, title: 'None', year: 1, hasFile: false },
            { id: 4, title: 'Short', year: 1, runtime: 7, hasFile: false }
          ].map((m) => ({ monitored: true, images: [], ...m }))
        )
  const result = await library()
  expect(result.movies.map((m) => [m.id, m.runtime])).toEqual([
    [2, null],
    [3, null],
    [4, 7]
  ])
  expect(result.tags).toEqual([{ id: 1, label: 'Shorts' }])
})

test('an unreachable Radarr is reported as a connection problem', async () => {
  process.env.RADARR_URL = `http://127.0.0.1:${await closedPort()}`
  expect((await failure(library)).message).toBe(
    'Could not reach Radarr. Check its address and the server network connection.'
  )
})

test('a rejected or wrong API key is named without revealing it', async () => {
  process.env.RADARR_API_KEY = 'wrong-key'
  const error = await failure(library)
  expect(error.message).toBe(
    'Radarr rejected the API key. Check RADARR_API_KEY.'
  )
  expect(error.message).not.toContain('wrong-key')
  reply = () => new Response(null, { status: 403 })
  process.env.RADARR_API_KEY = key
  expect((await failure(library)).message).toBe(
    'Radarr rejected the API key. Check RADARR_API_KEY.'
  )
})

test('server errors, unreadable bodies and unexpected shapes each get their own message', async () => {
  reply = () => new Response(null, { status: 502 })
  expect((await failure(library)).message).toBe(
    'Radarr returned HTTP 502. Try again after checking Radarr.'
  )
  reply = () => new Response('<html>login</html>', { status: 200 })
  expect((await failure(library)).message).toBe(
    'Radarr returned an unreadable response.'
  )
  reply = () => Response.json([{ id: 'one', title: 1 }])
  expect((await failure(library)).message).toBe(
    'Radarr returned unexpected movie or tag data. Check your Radarr version.'
  )
})

test('a redirect is refused rather than followed with the API key', async () => {
  let followed = false
  const elsewhere = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch() {
      followed = true
      return Response.json([])
    }
  })
  try {
    reply = () =>
      Response.redirect(`http://127.0.0.1:${elsewhere.port}/api/v3/movie`)
    expect((await failure(library)).message).toBe(
      'Could not reach Radarr. Check its address and the server network connection.'
    )
    expect(followed).toBe(false)
  } finally {
    await elsewhere.stop(true)
  }
})

test('posters pass through only as JPEGs, with a 404 when Radarr has none', async () => {
  reply = (pathname) =>
    pathname.endsWith('/1/poster-250.jpg')
      ? new Response('jpeg', { headers: { 'Content-Type': 'image/jpeg' } })
      : pathname.endsWith('/2/poster-250.jpg')
        ? new Response('<svg/>', {
            headers: { 'Content-Type': 'image/svg+xml' }
          })
        : new Response(null, { status: 404 })
  const ok = await poster(1, 250)
  expect(ok.headers.get('Content-Type')).toBe('image/jpeg')
  expect(ok.headers.get('Cache-Control')).toBe('private, max-age=86400')
  expect(await ok.text()).toBe('jpeg')
  expect((await failure(() => poster(2, 250))).message).toBe(
    'Radarr could not supply this poster.'
  )
  const missing = await failure(() => poster(3, 250))
  expect(missing.status).toBe(404)
})

test('unexpected errors become a generic 500 that reveals no details', async () => {
  const response = await respond(async () => {
    throw new Error(`database password ${key}`)
  })
  expect(response.status).toBe(500)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  const body = await response.text()
  expect(body).not.toContain(key)
  expect(JSON.parse(body)).toEqual({
    error: 'The request failed. Check the server configuration and try again.'
  })
})
