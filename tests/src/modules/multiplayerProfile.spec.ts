import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import RoomHandle from '../../../src/modules/multiplayer/transport/RoomHandle'
import StateSync from '../../../src/modules/multiplayer/transport/StateSync'
import { frame, unframe, SendBudget, type Reservation, type Session } from '../../../src/modules/multiplayer/transport/protocol'
import { profile, type Profile } from '../../../src/modules/multiplayer/transport/profile'
import type HttpClient from '../../../src/modules/multiplayer/transport/HttpClient'
import type { NativeEvents } from '../../../src/modules/multiplayer/transport/NativeConnection'
import fixture from '../../fixtures/unified-multiplayer.json'

const self = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const host = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const roomId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const base = { roomId, ownerEpoch: '1', revision: '1' }
const metadata = { id: roomId, region: 'us', hostEpoch: '1', hostPlayerId: host, hostStatus: 'active', syncStarted: false, maxPlayers: 100 }
const reservation = { ...base, playerId: self, connectionGeneration: '1' } as unknown as Reservation
const transport = vi.hoisted(() => ({
    events: null as NativeEvents | null, send: vi.fn(), sendBytes: vi.fn(), buffered: 0,
    open: true, connect: vi.fn(async () => {}), ping: vi.fn(), stop: vi.fn(), receivedAt: Date.now(),
}))
vi.mock('../../../src/modules/multiplayer/transport/NativeConnection', () => ({
    default: class {
        constructor(events: NativeEvents) {
            transport.events = events
            return transport
        }
    },
    needsRejoin: () => false, terminalClose: () => undefined,
}))
function control(event: string, payload: object) {
    transport.events!.control({ v: 1, event, payload: { ...base, ...payload } })
}
async function welcome(room: RoomHandle, multiplayer?: object) {
    const opened = room.connect(reservation)
    await vi.waitFor(() => expect(transport.events).toBeTruthy())
    control('welcome', {
        room: { ...metadata, maxPlayers: multiplayer === fixture.classicProfile ? 16 : 100 },
        selfPlayerId: self, players: [{ id: self }], connectionGeneration: '1', inviteCode: 'R1234567', multiplayer,
    })
    await opened
}
function handle(dedicated = true) {
    return new RoomHandle({ knownRegionOf: () => 'us' } as unknown as HttpClient,
        { region: 'us', hosting: dedicated ? 'dedicated' : undefined } as Session, vi.fn())
}
beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    transport.buffered = 0
    transport.events = null
})
afterEach(() => vi.useRealTimers())

test('old server has no negotiation and no binary self delivery, JSON still works', async () => {
    const room = handle(false)
    await welcome(room)
    expect(transport.send).not.toHaveBeenCalled()
    const error = vi.fn(), received = vi.fn()
    room.onError(error)
    room.onMessage(received)
    room.send('move', new Uint8Array([9]), 'all')
    room.send('move', { x: 2 }, 'others')
    await Promise.resolve()
    expect(received).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ code: 'BINARY_UNAVAILABLE' }))
    const { header, payload } = unframe(transport.sendBytes.mock.calls[0][1])
    expect(header).toEqual({ v: 1, type: 'move', to: 'others' })
    expect(JSON.parse(new TextDecoder().decode(payload))).toEqual({ x: 2 })
})

test('capabilities fence queued bytes, stale responses, incoming JSON-shaped bytes and reconnect', async () => {
    const room = handle(false)
    await welcome(room, fixture.classicProfile)
    expect(transport.send).toHaveBeenCalledWith('control', {
        v: 1, command: 'capabilities', requestId: expect.any(String), payload: { roomId, ownerEpoch: '1', bytes: true },
    })
    const error = vi.fn(), received = vi.fn()
    room.onError(error)
    room.onMessage(received)
    control('capabilities', { bytes: true, bytesRevision: '2' })
    const data = new Uint8Array([0, 49, 50, 0])
    room.send('action', data.subarray(1, 3), [host, self])
    data.fill(9)
    await Promise.resolve()
    const local = received.mock.calls[0][0].data
    expect([...local]).toEqual([49, 50])
    local[0] = 0
    const { header, payload } = unframe(transport.sendBytes.mock.calls[0][1])
    expect(header).toEqual({ type: 'action', v: 1, to: [host], bytesRevision: '2', encoding: 'bytes' })
    expect([...payload]).toEqual([49, 50])
    const incoming = { v: 1, from: host, type: 'action', ownerEpoch: '1' }
    transport.events!.relay(frame({ ...incoming, encoding: 'bytes', bytesRevision: '2' }, payload))
    transport.events!.relay(frame(incoming, payload))
    expect(received.mock.calls[1][0].data).toEqual(new Uint8Array([49, 50]))
    expect(received.mock.calls[2][0].data).toBe(12)
    transport.buffered = 100000
    room.send('action', data)
    control('capabilities', { bytes: false, bytesRevision: '3' })
    control('capabilities', { bytes: true, bytesRevision: '2' })
    room.send('action', data, self)
    await vi.advanceTimersByTimeAsync(20)
    expect(error).toHaveBeenCalledTimes(2)
    control('capabilities', { bytes: true, bytesRevision: '4' })
    room.send('action', data)
    transport.events = null
    await welcome(room)
    transport.buffered = 0
    room.send('action', data)
    await vi.advanceTimersByTimeAsync(100)
    expect(error).toHaveBeenCalledTimes(3)
    expect(transport.sendBytes).toHaveBeenCalledTimes(1)
})

test('byte and age bounds reject without replay, controls remain separate', async () => {
    const room = handle()
    await welcome(room, fixture.welcomeProfile)
    const error = vi.fn()
    room.onError(error)
    transport.buffered = 100000
    for (let i = 0; i < 16; i++) room.send('m', new Uint8Array(65536))
    expect(error).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(error).toHaveBeenCalledTimes(16)
    for (let i = 0; i < 1001; i++) room.send('m', null)
    expect(error).toHaveBeenCalledTimes(17)
    transport.events!.closed(4010)
    transport.buffered = 0
    await vi.advanceTimersByTimeAsync(50)
    expect(transport.sendBytes).not.toHaveBeenCalled()
})

test('profile and framing bounds fail closed', async () => {
    const room = handle()
    await expect(welcome(room)).rejects.toMatchObject({ code: 'PROTOCOL_VIOLATION' })
    for (const syncHz of [0, -1, 101, 1.5, NaN, Infinity]) {
        const bad = { ...fixture.welcomeProfile, limits: { ...fixture.welcomeProfile.limits, syncHz } }
        expect(() => profile(bad as Profile, true)).toThrow()
    }
    const header = { to: Array.from({ length: 101 }, () => crypto.randomUUID()) }
    expect(() => frame(header, new Uint8Array())).toThrow()
    const packet = frame(header, new Uint8Array(), 8192)
    expect(() => unframe(packet)).toThrow()
    expect(unframe(packet, 8192).header).toEqual(header)
    const budget = new SendBudget({ ...fixture.welcomeProfile.limits, packetBurst: 1 })
    expect(budget.take(100)).toBe(true)
    expect(budget.take(100)).toBe(false)
    vi.advanceTimersByTime(10)
    expect(budget.take(100)).toBe(true)
})

test.each([10, 50, 100])('sync clamps to %i Hz, preserves first frame, and resets on reconnect', (syncHz) => {
    const context = {
        ...base, hostStatus: 'preparing' as 'preparing' | 'active', syncStarted: false, hostPlayerId: host,
        playerId: host, hostEpoch: '1', generation: 1, connected: true, dedicated: true,
        limits: { ...fixture.welcomeProfile.limits, syncHz },
    }
    const bytes = vi.fn(() => true), send = vi.fn((_msg: object) => true)
    const sync = new StateSync({ context: () => context, control: send, bytes, changed: vi.fn(), error: vi.fn(), rejoin: vi.fn() },
        { getState: () => ({ t: Date.now() }), applyState: vi.fn(), updatesPerSecond: 100 })
    sync.connected()
    const register = send.mock.calls[0][0]
    sync.control({ ...register, kind: 'registered' })
    vi.advanceTimersByTime(1000)
    expect(bytes).toHaveBeenCalledTimes(1)
    context.hostStatus = 'active'
    sync.metadata()
    sync.control({ ...register, kind: 'state_accepted', seq: '1', hostEpoch: '1' })
    expect(sync.isHost).toBe(true)
    vi.advanceTimersByTime(1000)
    expect(bytes).toHaveBeenCalledTimes(syncHz + 1)
    context.generation++
    context.limits.syncHz = 10
    sync.connected()
    sync.control({ ...send.mock.calls.at(-1)![0], kind: 'registered' })
    vi.advanceTimersByTime(99)
    expect(bytes).toHaveBeenCalledTimes(syncHz + 1)
    vi.advanceTimersByTime(1)
    expect(bytes).toHaveBeenCalledTimes(syncHz + 2)
})

test('late Dedicated client requests and applies fresh full state on each connection without candidacy', async () => {
    const room = handle()
    const applyState = vi.fn()
    const getState = vi.fn()
    for (let generation = 1; generation <= 2; generation++) {
        transport.events = null
        const promise = room.connect(reservation)
        await vi.waitFor(() => expect(transport.events).toBeTruthy())
        control('welcome', {
            room: { ...metadata, syncStarted: true }, selfPlayerId: self, players: [{ id: self }],
            connectionGeneration: '1', inviteCode: 'R1234567', multiplayer: { ...fixture.welcomeProfile, syncMode: 'sync' },
        })
        await promise
        if (generation === 1) room.syncState({ getState, applyState })
        expect(room.isReady).toBe(false)
        expect(room.isHost).toBe(false)
        const [channel, register] = transport.send.mock.calls.at(-1)!
        expect(channel).toBe('sync_control')
        expect(register).toMatchObject({ kind: 'register', retained: null })
        const events = transport.events as NativeEvents | null
        events!.syncControl({ ...register, kind: 'registered' })
        await vi.advanceTimersByTimeAsync(100)
        expect(transport.send.mock.calls.at(-1)![1]).toMatchObject({ kind: 'request_state' })
        const packet = frame({ ...base, v: 1, from: host, hostEpoch: '1', seq: '1' },
            new TextEncoder().encode(JSON.stringify({ generation })))
        events!.snapshot(packet)
        expect(room.isReady).toBe(true)
        expect(applyState).toHaveBeenLastCalledWith({ generation })
        expect(applyState).toHaveBeenCalledTimes(generation)
        await vi.advanceTimersByTimeAsync(1000)
        expect(transport.send.mock.calls.at(-1)![1]).toMatchObject({ kind: 'applied', seq: '1' })
    }
    expect(getState).not.toHaveBeenCalled()
})

test('Relay still elects the player, fences old errors and requires first acceptance per epoch', () => {
    const context = {
        ...base, hostStatus: 'preparing' as 'preparing' | 'active', syncStarted: false, hostPlayerId: self,
        playerId: self, hostEpoch: '1', generation: 1, connected: true, dedicated: false,
        limits: fixture.classicProfile.limits,
    }
    const bytes = vi.fn((_value: Uint8Array) => true), send = vi.fn((_msg: object) => true)
    const sync = new StateSync({ context: () => context, control: send, bytes, changed: vi.fn(), error: vi.fn(), rejoin: vi.fn() },
        { getState: () => ({}), applyState: vi.fn() })
    sync.connected()
    const registration = send.mock.calls[0][0]
    sync.control({ ...registration, kind: 'registered' })
    for (const hostEpoch of ['1', '2']) {
        Object.assign(context, { hostStatus: 'preparing', hostEpoch })
        sync.metadata()
        sync.control({ ...registration, kind: 'error', code: 'STALE_HOST', requestHostEpoch: '0' })
        vi.advanceTimersByTime(100)
        expect(unframe(bytes.mock.calls.at(-1)![0]).header).toMatchObject({ hostEpoch, seq: '1' })
        context.hostStatus = 'active'
        sync.metadata()
        expect(sync.isHost).toBe(false)
        sync.control({ ...registration, kind: 'state_accepted', seq: '1', hostEpoch })
        expect(sync.isHost).toBe(true)
    }
})

test('dedicated roster must contain self but not the host', async () => {
    const room = handle()
    const promise = room.connect(reservation)
    await vi.waitFor(() => expect(transport.events).toBeTruthy())
    control('welcome', {
        room: metadata, selfPlayerId: self, players: [{ id: host }], connectionGeneration: '1',
        inviteCode: 'R1234567', multiplayer: fixture.welcomeProfile,
    })
    await expect(promise).rejects.toMatchObject({ code: 'PROTOCOL_VIOLATION' })
})
