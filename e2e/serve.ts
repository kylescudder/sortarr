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
const mock = Bun.serve({
  hostname: '127.0.0.1',
  port: radarrPort,
  async fetch(request) {
    const pathname = new URL(request.url).pathname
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
      return new Response(null, { status: 401 })
    requests.push(pathname)
    if (mode === 'unauthorized') return new Response(null, { status: 401 })
    if (pathname === '/radarr/api/v3/movie')
      return Response.json(
        [...movies, ...(mode === 'many' ? extras : [])].map((m) =>
          mode === 'downloaded' && m.id === 1 ? { ...m, hasFile: true } : m
        )
      )
    if (pathname === '/radarr/api/v3/tag')
      return Response.json([{ id: 1, label: 'Director shorts' }])
    if (pathname === '/radarr/api/v3/command') {
      if (mode === 'search-failed') return new Response(null, { status: 500 })
      const body = await request.json()
      if (
        mode === 'slow-command' &&
        !(await new Promise<boolean>((settle) => held.push(settle)))
      )
        return new Response(null, { status: 503 })
      commands.push(body)
      return Response.json({ id: 42, status: 'queued' }, { status: 201 })
    }
    const poster = pathname.match(
      /^\/radarr\/api\/v3\/mediacover\/(\d+)\/poster-(250|500)\.jpg$/
    )
    if (poster)
      return ['1', '2'].includes(poster[1])
        ? new Response(posterJpeg, {
            headers: { 'Content-Type': 'image/jpeg' }
          })
        : new Response(null, { status: 404 })
    if (pathname === '/radarr/api/v3/command/42')
      return Response.json({ id: 42, status: commandStatus })
    if (pathname === '/radarr/api/v3/queue' && mode === 'queue-failed')
      return new Response(null, { status: 500 })
    if (pathname === '/radarr/api/v3/queue')
      return Response.json({ records: queue })
    if (pathname === '/radarr/api/v3/history/since') return Response.json(grabs)
    return new Response(null, { status: 404 })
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
