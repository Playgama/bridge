import { MessageChannel, MessagePort } from 'node:worker_threads'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type PlaygamaBridge from '../../../src/PlaygamaBridge'
import { unframe } from '../../../src/modules/multiplayer/transport/protocol'
import fixture from '../../fixtures/unified-multiplayer.json'

const roomId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const hostId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const playerId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const assignment = { roomId, hostId, ownerEpoch: '1', connectionGeneration: '2' }
const role = { hostEpoch: '1', hostPlayerId: hostId, hostStatus: 'preparing', syncStarted: false }
let sdk: PlaygamaBridge
let runner: MessagePort
let page: MessagePort
let messages: any[]
const socket = vi.fn()
const http = vi.fn()
function control(event: string, payload: object) {
    runner.postMessage({ channel: 'control', data: { v: 1, event, payload: { roomId, ownerEpoch: '1', revision: '1', ...payload } } })
}
async function initialize(syncMode = 'raw') {
    vi.stubGlobal('playgamaLaunch', Object.freeze({ role: 'host', group: { properties: { map: 2 }, maxPlayers: 8 }, syncMode }))
    expect(window.playgamaLaunch?.group.properties).toEqual({ map: 2 })
    await sdk.initialize()
    expect(sdk.multiplayer.isHost).toBe(false)
    expect(sdk.multiplayer.playerId).toBeNull()
}
function welcome(syncMode: string, override: object = {}) {
    runner.postMessage({ v: 1, assignment })
    control('welcome', {
        room: { ...role, id: roomId, creatorId: playerId, maxPlayers: 8, properties: {}, region: 'us' },
        players: [], selfPlayerId: hostId, connectionGeneration: '2', inviteCode: 'R1234567',
        multiplayer: { ...fixture.welcomeProfile, role: 'host', syncMode }, ...override,
    })
}
beforeEach(async () => {
    vi.resetModules()
    vi.stubGlobal('WebSocket', socket.mockReset())
    vi.stubGlobal('fetch', http.mockReset())
    vi.stubGlobal('MessagePort', MessagePort)
    const channel = new MessageChannel()
    runner = channel.port1
    page = channel.port2
    messages = []
    runner.on('message', data => messages.push(data))
    vi.stubGlobal('playgamaHostPort', page)
    const Bridge = (await import('../../../src/PlaygamaBridge')).default
    sdk = new Bridge()
})
afterEach(() => {
    sdk.multiplayer?.leaveRoom()
    runner.close()
    page.close()
    vi.unstubAllGlobals()
    expect(http).not.toHaveBeenCalled()
    expect(socket).not.toHaveBeenCalled()
})

test('raw host uses one port, no session, ads, synthetic sync, roster seat or election', async () => {
    const storage = vi.spyOn(Storage.prototype, 'getItem')
    await initialize()
    const mp = sdk.multiplayer
    const changed = vi.fn()
    mp.on('multiplayer_host_changed', changed)
    const entry = mp.joinOrCreateRoom()
    await vi.waitFor(() => expect(messages).toEqual([{ v: 1, open: true }]))
    expect(mp.isHost).toBe(false)
    welcome('raw')
    control('host_changed', { ...role, hostStatus: 'active' })
    expect(await entry).toBe('R1234567')
    expect(mp.playerId).toBe(hostId)
    expect(mp.hostId).toBe(hostId)
    expect(mp.isHost).toBe(true)
    expect(mp.players).toEqual([])
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ id: hostId, name: '', isHost: true }))
    expect(storage).not.toHaveBeenCalled()
    storage.mockRestore()
    control('player_joined', { player: { id: playerId, name: '', properties: {} } })
    await vi.waitFor(() => expect(mp.players.map(p => p.id)).toEqual([playerId]))
    mp.send('move', new Uint8Array([9]), { to: 'all' })
    await vi.waitFor(() => expect(messages.map(m => m.channel)).toEqual([undefined, 'relay']))
    expect(unframe(messages[1].data).header).toMatchObject({ encoding: 'bytes', to: 'others' })
    runner.postMessage({ v: 1, closed: true })
    await vi.waitFor(() => expect(mp.state).toBe('disconnected'))
    expect(mp.isHost).toBe(false)
    await expect(mp.createRoom()).rejects.toThrow()
})

test('host capture proceeds in preparing, readiness waits for current state_accepted', async () => {
    await initialize('sync')
    const mp = sdk.multiplayer
    const getState = vi.fn(() => ({ start: true }))
    const entry = mp.createRoom({ syncState: { getState, applyState: vi.fn(), updatesPerSecond: 100 } })
    await vi.waitFor(() => expect(messages).toHaveLength(1))
    welcome('sync')
    await vi.waitFor(() => expect(messages[1]?.channel).toBe('sync_control'))
    const registration = messages[1].data
    expect(registration).toMatchObject({ kind: 'register', retained: null })
    runner.postMessage({ channel: 'sync_control', data: { ...registration, kind: 'registered' } })
    await vi.waitFor(() => expect(messages[2]?.channel).toBe('sync_state'))
    expect(getState).toHaveBeenCalledTimes(1)
    expect(mp.isHost).toBe(false)
    control('host_changed', { ...role, hostStatus: 'active', syncStarted: true })
    const accepted = { ...registration, kind: 'state_accepted', hostEpoch: '1', seq: '1' }
    runner.postMessage({ channel: 'sync_control', data: { ...accepted, hostEpoch: '2' } })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(mp.isHost).toBe(false)
    runner.postMessage({ channel: 'sync_control', data: accepted })
    await entry
    expect(mp.isHost).toBe(true)
    control('host_changed', { ...role, hostEpoch: '2' })
    await vi.waitFor(() => expect(mp.state).toBe('disconnected'))
    expect(mp.isHost).toBe(false)
})

test.each([{ selfPlayerId: playerId }, { ownerEpoch: '2' }, { roomId: playerId },
    { players: [{ id: hostId }] }, { connectionGeneration: '3' }, { multiplayer: fixture.welcomeProfile },
])('mismatched assignment fails closed %j', async override => {
    await initialize()
    const denied = expect(sdk.multiplayer.createRoom()).rejects.toThrow()
    await vi.waitFor(() => expect(messages).toHaveLength(1))
    welcome('raw', override)
    await denied
    expect(sdk.multiplayer.isHost).toBe(false)
})

test('a flag cannot select another room or open the player transport', async () => {
    await initialize()
    await expect(sdk.multiplayer.joinRoom('R1234567')).rejects.toThrow()
    vi.stubGlobal('playgamaHostPort', undefined)
    await expect(sdk.multiplayer.joinOrCreateRoom()).rejects.toThrow()
    expect(messages).toEqual([])
})

test('closing the other end terminates the host without recovery', async () => {
    await initialize()
    const entry = sdk.multiplayer.createRoom()
    await vi.waitFor(() => expect(messages).toHaveLength(1))
    welcome('raw')
    control('host_changed', { ...role, hostStatus: 'active' })
    await entry
    runner.close()
    await vi.waitFor(() => expect(sdk.multiplayer.state).toBe('disconnected'))
    expect(sdk.multiplayer.isHost).toBe(false)
})

test.each([true, false])('raw host waits for committed activation, success=%s', async active => {
    await initialize()
    const mp = sdk.multiplayer
    const settled = vi.fn()
    const entry = mp.createRoom().then(settled, () => settled('closed'))
    await vi.waitFor(() => expect(messages).toHaveLength(1))
    welcome('raw')
    // Let the preparing welcome reach the SDK before confirming or closing the port.
    await new Promise<void>(resolve => {
        page.once('message', () => setTimeout(resolve, 10))
        control('host_changed', role)
    })
    expect(settled).not.toHaveBeenCalled()
    expect(mp.isHost).toBe(false)
    if (active) control('host_changed', { ...role, hostStatus: 'active' })
    else runner.postMessage({ v: 1, closed: true })
    await entry
    expect(settled).toHaveBeenCalledWith(active ? 'R1234567' : 'closed')
    expect(mp.isHost).toBe(active)
})
