import assert from 'node:assert/strict'
import test from 'node:test'
import { SourceGate } from '../src/server/gate.ts'

function harness(options: ConstructorParameters<typeof SourceGate>[0] = {}) {
  let time = 10_000
  const now = () => time
  const advance = (ms: number) => { time += ms }
  const gate = new SourceGate({ ...options, now, sleep: async ms => advance(ms) })
  return { gate, now, advance }
}

test('one request at a time, spaced starts, duplicate keys share the pending result', async () => {
  const { gate, now, advance } = harness({ spacingMs: 100 })
  const calls: number[] = []
  let finish!: () => void
  const release = new Promise<void>(resolve => { finish = resolve })
  const first = gate.run('phage', async () => {
    calls.push(now())
    await release
    advance(20)
    return 'first'
  })
  const second = gate.run('tailocin', async () => {
    calls.push(now())
    advance(150)
    return 'second'
  })
  await Promise.resolve()
  assert.deepEqual(calls, [10_000])
  assert.equal(gate.run('phage', async () => 'duplicate'), first)
  assert.equal(gate.run('tailocin', async () => 'duplicate'), second)
  assert.deepEqual(gate.status(), { pending: 2, retryAt: 0 })
  finish()
  assert.deepEqual(await Promise.all([first, second]), ['first', 'second'])
  await gate.run('phage', async () => calls.push(now()))
  assert.deepEqual(calls, [10_000, 10_100, 10_250])
  assert.equal(gate.status().pending, 0)
})

test('queue is bounded but accepts duplicates even at capacity', async () => {
  const { gate } = harness({ maxQueue: 1 })
  const first = gate.run('a', async () => 1)
  assert.equal(gate.run('a', async () => 2), first)
  await assert.rejects(gate.run('b', async () => 3), { code: 'SOURCE_BUSY', status: 503 })
  assert.equal(await first, 1)
  assert.equal(await gate.run('b', async () => 4), 4)
})

test('throttling blocks queued and incoming work, honors Retry-After, then probes once', async () => {
  const { gate, now, advance } = harness()
  const failure = Object.assign(new Error('throttled'), { status: 429, retryAfterMs: 300_000 })
  let calls = 0
  const fail = async () => { calls++; throw failure }
  const blocked = { code: 'SOURCE_COOLDOWN', status: 503, retryAfterMs: 300_000 }
  await Promise.all([
    assert.rejects(gate.run('a', fail), error => error === failure),
    assert.rejects(gate.run('b', fail), blocked),
    assert.rejects(gate.run('c', fail), blocked),
  ])
  assert.deepEqual(gate.status(), { retryAt: now() + 300_000, pending: 0 })
  advance(299_999)
  await assert.rejects(gate.run('d', fail), { ...blocked, retryAfterMs: 1 })
  assert.equal(calls, 1)
  advance(1)
  assert.equal(gate.status().retryAt, 0)
  await Promise.all([
    assert.rejects(gate.run('d', fail), error => error === failure),
    assert.rejects(gate.run('e', fail), blocked),
  ])
  assert.equal(calls, 2)
})

test('backoff doubles on consecutive errors and resets on success', async () => {
  const { gate, now, advance } = harness({ cooldownMs: 150, spacingMs: 0 })
  const fail = async () => { throw new Error('network error') }
  for (const wait of [150, 300, 600]) {
    await assert.rejects(gate.run('query', fail), /network error/)
    assert.equal(gate.status().retryAt, now() + wait)
    advance(wait)
  }
  assert.equal(await gate.run('query', async () => 'ok'), 'ok')
  await assert.rejects(gate.run('query', fail), /network error/)
  assert.equal(gate.status().retryAt, now() + 150)
})

test('default cooldown distinguishes throttling, transient errors, and invalid searches', async () => {
  for (const [status, delay] of [[403, 120_000], [429, 120_000], [503, 120_000], [500, 10_000], [400, 0], [404, 0]] as const) {
    const { gate, now } = harness()
    await assert.rejects(gate.run('query', async () => { throw { status } }), { status })
    assert.equal(gate.status().retryAt, delay ? now() + delay : 0)
  }
})
