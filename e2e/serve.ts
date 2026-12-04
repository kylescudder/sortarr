import { appendFileSync } from 'node:fs'
import sharp from 'sharp'
// Ports come from e2e/run.ts, which picks free ones.
const appPort = Number(process.env.E2E_PORT)
const radarrPort = Number(process.env.E2E_RADARR_PORT)
if (!appPort || !radarrPort)
  throw new Error('E2E_PORT and E2E_RADARR_PORT are set by bun run test:e2e.')
// localhost, not 127.0.0.1: WebAuthn refuses IP addresses as relying-party
// IDs, and the passkey test needs one. The server still binds 127.0.0.1.
const origin = `http://localhost:${appPort}`
const movies = [
  {
    id: 1,
    title: 'Doodlebug',
    images: [{ coverType: 'poster' }],
    year: 1997,
    runtime: 3,
    hasFile: false,
    monitored: true,
    isAvailable: true,
    tags: [1],
    genres: ['Thriller'],
    overview: 'An early short film about a man chasing an elusive creature.',
    status: 'released'
  },
  {
    id: 2,
    title: 'Meshes of the Afternoon',
    images: [{ coverType: 'poster' }],
    year: 1943,
    runtime: 14,
    hasFile: false,
    monitored: true,
    isAvailable: true,
    tags: [1],
    genres: ['Experimental'],
    overview: 'A dreamlike journey through familiar rooms.',
    status: 'released'
  },
  {
    id: 3,
    title: 'Following',
    year: 1998,
    runtime: 69,
    hasFile: false,
    monitored: true,
    isAvailable: true,
    tags: [],
    genres: ['Thriller'],
    overview: 'A writer follows strangers through London.',
    status: 'released'
  },
  {
    id: 4,
    title: 'Unknown Length',
    year: 2000,
    runtime: 0,
    hasFile: false,
    monitored: true,
    isAvailable: true,
    tags: [],
    genres: [],
    overview: '',
    status: 'released'
  },
  {
    id: 5,
    title: 'Already Downloaded',
    year: 2001,
    runtime: 1,
    hasFile: true,
    monitored: true,
    isAvailable: true,
    tags: [],
    genres: [],
    overview: '',
    status: 'released'
  },
  {
    id: 6,
    title: 'Unmonitored Short',
    year: 1990,
    runtime: 6,
    hasFile: false,
    monitored: false,
    isAvailable: true,
    tags: [],
    genres: [],
    overview: '',
    status: 'released'
  },
  {
    id: 7,
    title: 'Unreleased Short',
    year: 2030,
    runtime: 4,
    hasFile: false,
    monitored: true,
    isAvailable: false,
    tags: [],
    genres: [],
    overview: '',
    status: 'announced'
  }
]
// The 'many' mode adds 25 more missing films, more than one search may take.
const extras = Array.from({ length: 25 }, (_, index) => ({
  id: 100 + index,
  title: `Reel Filler ${String(index + 1).padStart(2, '0')}`,
  year: 2010,
  runtime: 30 + index,
  hasFile: false,
  monitored: true,
  isAvailable: true,
  tags: [],
  genres: ['Documentary'],
  overview: '',
  status: 'released'
}))
// A small JPEG standing in for Radarr's resized posters.
const posterJpeg = await sharp({
  create: { width: 250, height: 375, channels: 3, background: '#7a3d14' }
})
  .jpeg()
  .toBuffer()
let mode = ''
let commands: unknown[] = []
let requests: string[] = []
// Search progress: what Radarr reports for command 42, its queue and history.
let commandStatus = 'started'
let queue: unknown[] = []
let grabs: unknown[] = []
// The 'slow-command' mode holds each search until the test releases it, so a
// second submission can be made while the first is still with Radarr.
// A reset drops held searches instead, so one never reaches the next test.
let held: ((proceed: boolean) => void)[] = []
const settleHeld = (proceed: boolean) => {
  for (const settle of held) settle(proceed)
  held = []
}
// The fake answers only the calls Sortarr makes, as Radarr would: the right
// method, path, query and body, always with the API key. Anything else is
// refused and written to E2E_RADARR_UNEXPECTED, which fails the run
// (e2e/run.ts), even if the app copes with the refusal.
const unexpectedLog = process.env.E2E_RADARR_UNEXPECTED
function unexpected(request: Request, why: string, status: number) {
  const { pathname, search } = new URL(request.url)
  const line = `${request.method} ${pathname}${search}: ${why}`
  console.error(`[fake Radarr] unexpected request, ${line}`)
  if (unexpectedLog) appendFileSync(unexpectedLog, line + '\n')
  return new Response(null, { status })
}
const positiveInteger = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value > 0
// Radarr pages its queue, ten records at a time unless asked for more.
function queuePage(params: URLSearchParams) {
  const page = Number(params.get('page') ?? 1)
  const pageSize = Number(params.get('pageSize') ?? 10)
  return {
    page,
    pageSize,
    totalRecords: queue.length,
    records: queue.slice((page - 1) * pageSize, page * pageSize)
  }
}
const mock = Bun.serve({
  hostname: '127.0.0.1',
  port: radarrPort,
  async fetch(request) {
    const url = new URL(request.url)
    const { pathname } = url
    if (pathname === '/control' && request.method === 'POST') {
      const control = await request.json()
      if (control.release) {
        settleHeld(true)
        return Response.json({ ok: true })
      }
      if ('progress' in control) {
        // Change only Radarr's progress, keeping the rest of the fixture.
        commandStatus = control.progress.commandStatus ?? commandStatus
        queue = control.progress.queue ?? queue
        grabs = control.progress.grabs ?? grabs
        if (control.progress.mode !== undefined) mode = control.progress.mode
        return Response.json({ ok: true })
      }
      settleHeld(false)
      mode = control.mode || ''
      commands = []
      requests = []
      commandStatus = 'started'
      queue = []
      grabs = []
      return Response.json({ ok: true })
    }
    if (pathname === '/control')
      return Response.json({ commands, requests, waiting: held.length })
    if (request.headers.get('X-Api-Key') !== 'fixture-key')
      return unexpected(request, 'missing or wrong API key', 401)
    requests.push(pathname)
    if (mode === 'unauthorized') return new Response(null, { status: 401 })
    const route = pathname.replace(/^\/radarr\/api\/v3\//, '')
    const poster = route.match(/^mediacover\/(\d+)\/poster-(250|500)\.jpg$/)
    const known =
      ['movie', 'tag', 'queue', 'history/since'].includes(route) ||
      /^command(\/\d+)?$/.test(route) ||
      poster
    if (!pathname.startsWith('/radarr/api/v3/') || !known)
      return unexpected(request, 'not an endpoint Sortarr uses', 404)
    const method = route === 'command' ? 'POST' : 'GET'
    if (request.method !== method)
      return unexpected(request, `expected ${method}`, 405)

    if (route === 'movie')
      return Response.json(
        [...movies, ...(mode === 'many' ? extras : [])].map((m) =>
          mode === 'downloaded' && m.id === 1 ? { ...m, hasFile: true } : m
        )
      )
    if (route === 'tag')
      return Response.json([{ id: 1, label: 'Director shorts' }])
    if (route === 'command') {
      if (!request.headers.get('Content-Type')?.startsWith('application/json'))
        return unexpected(request, 'body is not JSON', 415)
      const body = await request.json().catch(() => null)
      const ids: unknown = body?.movieIds
      if (
        body?.name !== 'MoviesSearch' ||
        !Array.isArray(ids) ||
        !ids.length ||
        !ids.every(positiveInteger) ||
        new Set(ids).size !== ids.length
      )
        return unexpected(
          request,
          `not a MoviesSearch for distinct film IDs: ${JSON.stringify(body)}`,
          400
        )
      if (mode === 'search-failed') return new Response(null, { status: 500 })
      if (
        mode === 'slow-command' &&
        !(await new Promise<boolean>((settle) => held.push(settle)))
      )
        return new Response(null, { status: 503 })
      commands.push(body)
      return Response.json({ id: 42, status: 'queued' }, { status: 201 })
    }
    if (poster)
      return ['1', '2'].includes(poster[1])
        ? new Response(posterJpeg, {
            headers: { 'Content-Type': 'image/jpeg' }
          })
        : new Response(null, { status: 404 })
    // Radarr forgets finished commands, so an old ID is a plain 404.
    if (route.startsWith('command/'))
      return route === 'command/42'
        ? Response.json({ id: 42, status: commandStatus })
        : new Response(null, { status: 404 })
    if (route === 'queue')
      return mode === 'queue-failed'
        ? new Response(null, { status: 500 })
        : Response.json(queuePage(url.searchParams))
    // history/since: Sortarr asks only for grabs since a given time.
    const since = url.searchParams.get('date')
    if (!since || Number.isNaN(Date.parse(since)))
      return unexpected(request, 'missing or invalid date', 400)
    if (url.searchParams.get('eventType') !== 'grabbed')
      return unexpected(request, 'expected eventType=grabbed', 400)
    return Response.json(grabs)
  }
})
const child = Bun.spawn(['bun', 'server/production.ts'], {
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(appPort),
    APP_ORIGIN: origin,
    BETTER_AUTH_URL: origin,
    RADARR_URL: `http://127.0.0.1:${radarrPort}/radarr`,
    RADARR_API_KEY: 'fixture-key'
  },
  stdout: 'inherit',
  stderr: 'inherit'
})
process.on('SIGTERM', () => {
  child.kill()
  void mock.stop()
  process.exit(0)
})
process.on('SIGINT', () => {
  child.kill()
  void mock.stop()
  process.exit(0)
})
await child.exited
await mock.stop()

export {}
