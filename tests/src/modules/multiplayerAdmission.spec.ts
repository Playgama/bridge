import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import HttpClient from '../../../src/modules/multiplayer/transport/HttpClient'
import { admit } from '../../../src/modules/multiplayer/transport/admission'
import { qaEndpoint } from '../../../src/modules/multiplayer/transport/qa'
import fixture from '../../fixtures/unified-multiplayer.json'

const apiBase = 'https://gateway.test/api/bridge/v1/relay'
const origin = 'https://qa.test'
const config = { apiBase, dedicated: true, appToken: 'app' }
const session = {
    hosting: 'dedicated' as const, protocolVersion: 1 as const, sessionId: 'session', sessionToken: 'token',
    apiBase: apiBase + '/regions/us', region: 'us', expiresAt: '2099-01-01T00:00:00Z',
}
const reply = (status: number, data: object) => new Response(JSON.stringify(data), { status })
const fetchMock = vi.fn()
const connect = vi.fn()
let http: HttpClient
let controller: AbortController
function enter() {
    return admit({
        http, session, path: '/rooms/join-or-create', body: fixture.joinOrCreate,
        signal: controller.signal, deadline: Date.now() + 120000, connect,
    })
}

beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('DEDICATED_QA_ORIGIN', origin)
    vi.stubGlobal('DEDICATED_API_BASE', apiBase)
    vi.stubGlobal('fetch', fetchMock.mockReset())
    vi.spyOn(Math, 'random').mockReturnValue(0)
    controller = new AbortController()
    connect.mockReset()
    http = new HttpClient(config, () => ({}))
})
afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

test.each([[1000, 45000, 45], [1, 33500, 46]])('pending %i ms: bounded POST and fresh cleanup key', async (retryAfterMs, end, count) => {
    fetchMock.mockImplementation((url: string) => url.endsWith('/leave')
        ? new Promise(() => {}) : reply(202, { status: 'pending', retryAfterMs }))
    const done = expect(enter()).rejects.toMatchObject({ code: 'NETWORK_TIMEOUT' })
    await vi.advanceTimersByTimeAsync(end - 1)
    expect(fetchMock.mock.calls.every(([url]) => url.endsWith('/join-or-create'))).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    await done
    controller.abort()
    const attempts = fetchMock.mock.calls.slice(0, -1)
    expect(attempts).toHaveLength(count)
    const key = attempts[0][1].headers['Idempotency-Key']
    for (const [, init] of attempts) {
        expect(init.headers['Idempotency-Key']).toBe(key)
        expect(JSON.parse(init.body)).toEqual(fixture.joinOrCreate)
    }
    const [url, cleanup] = fetchMock.mock.calls.at(-1)!
    expect(url).toBe(session.apiBase + '/rooms/leave')
    expect(JSON.parse(cleanup.body)).toEqual({ targetIdempotencyKey: key })
    expect(cleanup.headers['Idempotency-Key']).not.toBe(key)
    expect(cleanup.signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(5000)
    expect(cleanup.signal.aborted).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(count + 1)
    expect(connect).not.toHaveBeenCalled()
})

test('abort before POST is free, abort racing grant never connects and cancels once', async () => {
    controller.abort()
    await expect(enter()).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(fetchMock).not.toHaveBeenCalled()
    controller = new AbortController()
    let grant!: () => void
    fetchMock.mockImplementationOnce(() => new Promise(resolve => {
        grant = () => resolve(reply(200, { status: 'grant', reservation: { roomId: 'room' } }))
    })).mockResolvedValueOnce(reply(200, {}))
    const result = enter()
    grant()
    controller.abort()
    await expect(result).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(connect).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(false)
})

test('409 CANCELLED is terminal', async () => {
    fetchMock.mockResolvedValueOnce(reply(409, { error: { code: 'CANCELLED' } }))
    await expect(enter()).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
})

test('fresh parent proof per session POST, memory reuse and no Relay storage access', async () => {
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    const parent = { postMessage: vi.fn(({ type, nonce }, target) => {
        expect(type).toBe('playgama:dedicated:request')
        expect(target).toBe(origin)
        const data = { type: 'playgama:dedicated:ticket', nonce, ticket: 'wrong' }
        for (const event of [
            { origin: origin + '.test', source: parent, data }, { origin, source: window, data },
            { origin, source: parent, data: { ...data, nonce: 'wrong' } },
            { origin, source: parent, data: { ...data, ticket: nonce } },
        ]) window.dispatchEvent(new MessageEvent('message', event as MessageEventInit))
    }) }
    vi.stubGlobal('parent', parent)
    expect(qaEndpoint()).toBe(apiBase)
    expect(() => qaEndpoint('https://other.test')).toThrow()
    fetchMock.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(reply(200, session))
    const a = new HttpClient(config, () => ({}))
    const pending = Promise.all([a.session(), a.session()])
    await vi.advanceTimersByTimeAsync(500)
    const [one, two] = await pending
    expect(one).toBe(two)
    expect(await a.session()).toBe(one)
    expect(parent.postMessage).toHaveBeenCalledTimes(2)
    const tickets = fetchMock.mock.calls.map(([, request]) => {
        expect(request.headers).toMatchObject({ 'x-platform-id': 'qa_tool', 'x-public-token': 'app' })
        expect(request.redirect).toBe('error')
        expect(JSON.parse(request.body)).toEqual(fixture.session)
        return request.headers['x-dedicated-ticket']
    })
    expect(tickets).toEqual(parent.postMessage.mock.calls.map(([message]) => message.nonce))
    expect(tickets[0]).not.toBe(tickets[1])
    fetchMock.mockResolvedValueOnce(reply(200, { ...session, hosting: undefined }))
    await expect(http.session()).rejects.toMatchObject({ code: 'PROTOCOL_VIOLATION' })
    expect(read).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
})

test('silent parent fails before HTTP after five seconds', async () => {
    vi.stubGlobal('parent', { postMessage: vi.fn() })
    const failure = expect(http.session()).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await vi.advanceTimersByTimeAsync(5000)
    await failure
    expect(fetchMock).not.toHaveBeenCalled()
})

test('two 202 responses wait for retryAfterMs then connect only on grant', async () => {
    fetchMock.mockImplementationOnce(() => reply(202, { status: 'pending', retryAfterMs: 1000 }))
        .mockImplementationOnce(() => reply(202, { status: 'pending', retryAfterMs: 1000 }))
        .mockImplementationOnce(() => reply(200, { status: 'grant', reservation: { roomId: 'room' } }))
    const result = enter()
    await vi.advanceTimersByTimeAsync(999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(connect).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await result
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(connect).toHaveBeenCalledTimes(1)
    expect(new Set(fetchMock.mock.calls.map(([, request]) => request.headers['Idempotency-Key'])).size).toBe(1)
})

test('leaveRoom aborts an in-flight handshake and never falls back to a player session', async () => {
    const { default: bridgeConfig } = await import('../../../src/lib/bridge-config')
    vi.spyOn(bridgeConfig, 'getValues').mockReturnValue({ saas: { publicToken: 'app' },
        multiplayer: { type: 'dedicated', configVersion: 2 } })
    const { default: MultiplayerModule } = await import('../../../src/modules/multiplayer/MultiplayerModule')
    const module = new MultiplayerModule().initialize({ platformId: 'qa_tool' } as never)
    const parent = { postMessage: ({ nonce }: { nonce: string }) => {
        window.dispatchEvent(new MessageEvent('message', {
            origin, source: parent as unknown as Window, data: { type: 'playgama:dedicated:ticket', nonce, ticket: 'ticket' },
        }))
    } }
    vi.stubGlobal('parent', parent)
    const close = vi.fn()
    const socket = vi.fn(function () { return { close } })
    vi.stubGlobal('WebSocket', socket)
    fetchMock.mockResolvedValueOnce(reply(200, session))
        .mockResolvedValueOnce(reply(200, { status: 'grant', reservation: {
            roomId: 'room', colyseus: { roomId: 'native', processId: 'process', sessionId: 'seat' },
        } }))
        .mockResolvedValueOnce(reply(200, {}))
    const result = expect(module.joinOrCreateRoom()).rejects.toThrow()
    await vi.waitFor(() => expect(socket).toHaveBeenCalledTimes(1))
    module.leaveRoom()
    await result
    expect(module.state).toBe('disconnected')
    expect(close).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
        apiBase + '/sessions', session.apiBase + '/rooms/join-or-create', session.apiBase + '/rooms/leave',
    ])
    const [, initial, cleanup] = fetchMock.mock.calls
    expect(JSON.parse(cleanup[1].body)).toEqual({ targetIdempotencyKey: initial[1].headers['Idempotency-Key'] })
})
