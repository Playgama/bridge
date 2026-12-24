/* eslint-disable no-await-in-loop -- Each handle has one cancellable recovery sequence. */
/* eslint-disable max-classes-per-file -- Subscribers is private to the room handle. */
import HttpClient, { delay, remaining } from './HttpClient'
import type NativeConnection from './NativeConnection'
import type { NativeEvents } from './NativeConnection'
import HostConnection, { validId, type Assignment } from './HostConnection'
import { MULTIPLAYER_DEFAULTS } from '../constants'
import { positive, profile, type Profile } from './profile'
import StateSync from './StateSync'
import { MultiplayerError } from './types'
import { admit, terminalAdmissionError } from './admission'
import type {
    MultiplayerRoom, MultiplayerConnectionState, MultiplayerState, MultiplayerPlayer,
    MultiplayerProperties, MultiplayerRoomPatch, MultiplayerSyncOptions, MultiplayerRecipient,
    MultiplayerJson, MultiplayerMessage, MultiplayerBytesMessage,
} from './types'
import {
    uuid, decimal, encodeJson, frame, unframe, SendBudget, invitation, MAX_BUFFERED_BYTES, PING_INTERVAL_MS,
    RETURN_WINDOW_MS,
} from './protocol'
import type {
    Reservation, Session, RoomMetadata, Welcome,
} from './protocol'

class Subscribers<T> {
    private callbacks = new Set<(value: T) => void>()

    add(callback: (value: T) => void): () => void {
        this.callbacks.add(callback)
        return () => this.callbacks.delete(callback)
    }

    emit(value: T): void {
        this.callbacks.forEach((callback) => {
            try { callback(value) } catch (error) { console.error('Multiplayer observer failed', error) }
        })
    }

    clear(): void { this.callbacks.clear() }
}

interface PendingCommand {
    command: 'set_room' | 'set_player'
    payload: object
    nextAt: number
    deadline: number
    resolve(): void
    reject(error: MultiplayerError): void
}

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export default class RoomHandle implements MultiplayerRoom {
    private http?: HttpClient

    private session?: Session

    private assignment?: Assignment

    private removed: () => void

    private native?: NativeConnection | HostConnection

    private reservation!: Reservation

    private metadata!: RoomMetadata

    private members: MultiplayerPlayer[] = []

    private code = ''

    private ownerEpoch = ''

    private revision = '0'

    private generation = 0

    private state: MultiplayerConnectionState = 'reconnecting'

    private sync?: StateSync

    private closed = false

    private everConnected = false

    private controller = new AbortController()

    private recovery?: Promise<void>

    private leaving?: Promise<void>

    private welcome?: { resolve(): void; reject(error: MultiplayerError): void }

    private profile?: Profile

    private budget = new SendBudget()

    private queue: Array<{ packet: Uint8Array; expires: number; revision?: string }> = []

    private queuedBytes = 0

    private retry?: ReturnType<typeof setTimeout>

    private controls = new Map<string, PendingCommand>()

    private controlTokens = 4

    private controlAt = Date.now()

    private controlTimer?: ReturnType<typeof setInterval>

    private pingTimer?: ReturnType<typeof setInterval>

    private messages = new Subscribers<MultiplayerMessage>()

    private bytesMessages = new Subscribers<MultiplayerBytesMessage>()

    private playersChanged = new Subscribers<MultiplayerPlayer[]>()

    private stateChanged = new Subscribers<MultiplayerState>()

    private roomChanged = new Subscribers<MultiplayerRoom>()

    private errors = new Subscribers<MultiplayerError>()

    private pings = new Subscribers<number>()

    private get headerLimit(): number { return this.profile?.hosting === 'dedicated' ? 8192 : 2048 }

    get id(): string { return this.assignment?.roomId ?? this.reservation.roomId }

    get playerId(): string { return this.assignment?.hostId ?? this.reservation.playerId }

    get inviteCode(): string { return this.code }

    get players(): MultiplayerPlayer[] { return copy(this.members) }

    get syncMode(): Profile['syncMode'] { return this.profile?.syncMode }

    get properties(): MultiplayerProperties { return copy(this.metadata.properties) }

    constructor(http: HttpClient | undefined, session: Session | undefined, removed: () => void) {
        this.http = http
        this.session = session
        this.removed = removed
    }

    get hostPlayerId(): string | null { return this.metadata.hostPlayerId }

    get info(): RoomMetadata { return copy(this.metadata) }

    get connectionState(): MultiplayerConnectionState { return this.state }

    get isReady(): boolean {
        if (this.sync) return this.sync.isReady
        if (this.state !== 'connected' || this.syncMode === 'sync') return false
        return this.syncMode !== 'raw' || this.metadata.hostStatus === 'active'
    }

    get isHost(): boolean {
        return this.syncMode === 'raw' ? !!this.assignment && this.isReady : !!this.sync?.isHost
    }

    async connect(reservation?: Reservation, token?: string, timeoutMs = 10000): Promise<void> {
        if (this.closed) throw new MultiplayerError('CANCELLED')
        if (!!reservation !== !!this.session) throw new MultiplayerError('FORBIDDEN')
        this.clearQueue()
        this.native?.stop()
        if (reservation) this.reservation = reservation
        this.state = 'reconnecting'
        this.generation += 1
        const { generation } = this
        this.sync?.disconnected()
        const valid = (): boolean => generation === this.generation && !this.closed
        const onBytes = (bytes: Uint8Array, sync = false): void => {
            if (!valid() || this.state !== 'connected') return
            if (sync) this.sync?.snapshot(bytes)
            else this.receiveBytes(bytes)
        }
        const network = reservation ? await import(/* webpackChunkName: "multiplayer-native" */ './NativeConnection') : undefined
        if (!valid()) throw new MultiplayerError('CANCELLED')
        const events: NativeEvents = {
            control: (value) => { if (valid()) this.control(value) },
            syncControl: (value) => { if (valid()) this.sync?.control(value) },
            relay: (value) => onBytes(value),
            snapshot: (value) => onBytes(value, true),
            pong: (roundTripMs) => { if (valid()) this.pings.emit(roundTripMs) },
            closed: (code) => {
                if (!valid()) return
                const terminal = network ? network.terminalClose(code) : 'ROOM_ENDED'
                if (this.welcome) this.welcome.reject(new MultiplayerError(terminal || 'CONNECTION_LOST'))
                else if (terminal) this.finish(new MultiplayerError(terminal))
                else this.recover(network!.needsRejoin(code))
            },
        }
        const PlayerConnection = network?.default
        const native = PlayerConnection ? new PlayerConnection(events) : new HostConnection()
        this.native = native
        let timeout: ReturnType<typeof setTimeout> | undefined
        let abort = (): void => {}
        const welcomed = new Promise<void>((resolve, reject) => {
            this.welcome = { resolve, reject }
            abort = () => reject(new MultiplayerError('CANCELLED'))
            this.controller.signal.addEventListener('abort', abort, { once: true })
            timeout = setTimeout(() => reject(new MultiplayerError('WELCOME_TIMEOUT')), timeoutMs)
        })
        // consumeSeatReservation may resolve on JOIN_ROOM before welcome, or fail independently.
        const connecting = native instanceof HostConnection
            ? native.connect(events, (assignment) => { this.assignment = assignment })
            : native.connect(reservation!, this.session!.apiBase, this.controller.signal, token)
        connecting.catch((error) => {
            if (valid()) {
                this.welcome?.reject(error instanceof MultiplayerError
                    ? error : new MultiplayerError('CONNECTION_LOST'))
            }
        })
        try {
            await welcomed
            if (this.closed || generation !== this.generation) throw new MultiplayerError('CANCELLED')
            this.everConnected = true
            if (this.assignment) return
            if (!this.controlTimer) this.controlTimer = setInterval(() => this.flushControls(), 100)
            if (!this.pingTimer) this.pingTimer = setInterval(() => this.ping(), PING_INTERVAL_MS)
            this.ping()
        } catch (error) {
            if (valid()) {
                native.stop()
                this.state = 'reconnecting'
            }
            throw error
        } finally {
            clearTimeout(timeout)
            this.controller.signal.removeEventListener('abort', abort)
            if (valid()) this.welcome = undefined
        }
    }

    syncState<T extends object>(options: MultiplayerSyncOptions<T>): void {
        if (this.sync) throw new MultiplayerError('SYNC_ALREADY_CONFIGURED')
        if (this.closed) throw new MultiplayerError('NOT_CONNECTED')
        this.sync = new StateSync({
            context: () => ({
                ...this.metadata,
                roomId: this.id,
                playerId: this.playerId,
                ownerEpoch: this.ownerEpoch,
                generation: this.generation,
                limits: this.budget.limits,
                dedicated: this.profile?.hosting === 'dedicated',
                connected: this.state === 'connected' && !this.closed,
            }),
            control: (message) => this.sendControl('sync_control', message),
            bytes: (message) => this.sendFrame('sync_state', message),
            changed: () => this.emitState(),
            error: (error) => this.errors.emit(error),
            rejoin: () => this.recover(true),
        }, { ...options, applyState: (state) => options.applyState(state as T) })
        this.emitState()
        if (this.state === 'connected') this.sync.connected()
    }

    send(type: string, data: MultiplayerJson | Uint8Array, to: MultiplayerRecipient = 'others'): void {
        try {
            this.requireConnected()
            const binary = data instanceof Uint8Array
            if (binary && !this.profile?.bytes) throw new MultiplayerError('BINARY_UNAVAILABLE')
            const payload = binary ? data : encodeJson(data)
            if (typeof type !== 'string' || !type || new TextEncoder().encode(type).length > 64
                || payload.length > this.budget.limits.maxPayload) throw new MultiplayerError('INVALID_REQUEST')

            const target = to === 'host' ? this.hostPlayerId : to
            if (!target) throw new MultiplayerError('INVALID_REQUEST')
            const ids = Array.isArray(target) ? target : [target]
            const limit = this.metadata.maxPlayers + (this.profile?.hosting === 'dedicated' ? 1 : 0)
            if ((target !== 'others' && target !== 'all' && ids.some((id) => !validId(id)))
                || ids.length > limit || new Set(ids).size !== ids.length) throw new MultiplayerError('INVALID_REQUEST')

            const self = target === 'all' || ids.includes(this.playerId)
            const others = target === 'all' ? 'others' : target
            const remote = Array.isArray(target) ? ids.filter((id) => id !== this.playerId) : others
            const revision = binary ? this.profile!.bytesRevision : undefined
            if (remote !== this.playerId && remote.length) {
                const header = {
                    v: 1, type, to: remote, ...(binary ? { encoding: 'bytes', bytesRevision: revision } : {}),
                }
                this.enqueue(frame(header, payload, this.headerLimit), revision)
            }
            if (self) {
                const local = binary ? new Uint8Array(data) : copy(data)
                const { generation } = this
                queueMicrotask(() => {
                    if (generation === this.generation && this.state === 'connected') {
                        this.messages.emit({ type, data: local, from: this.playerId })
                    }
                })
            }
        } catch (error) {
            this.errors.emit(error instanceof MultiplayerError ? error : new MultiplayerError('INVALID_REQUEST'))
        }
    }

    sendBytes(type: string, data: Uint8Array, to?: MultiplayerRecipient): void {
        this.send(type, data, to)
    }

    private enqueue(packet: Uint8Array, revision?: string): void {
        if (packet.length > this.budget.limits.byteBurst) throw new MultiplayerError('INVALID_REQUEST')
        if (!this.queue.length && this.sendFrame('relay', packet)) return
        if (this.queue.length >= MULTIPLAYER_DEFAULTS.MAX_QUEUED_MESSAGES
            || this.queuedBytes + packet.length > 1048576) {
            throw new MultiplayerError('RATE_LIMITED')
        }
        this.queue.push({ packet, revision, expires: Date.now() + 5000 })
        this.queuedBytes += packet.length
        if (!this.retry) this.flush()
    }

    private flush(): void {
        this.retry = undefined
        while (this.queue.length) {
            const { packet, revision, expires } = this.queue[0]
            const invalid = revision && (!this.profile?.bytes || this.profile.bytesRevision !== revision)
            const expired = Date.now() >= expires
            if (!invalid && !expired && !this.sendFrame('relay', packet)) {
                this.retry = setTimeout(() => this.flush(), MULTIPLAYER_DEFAULTS.SEND_RETRY_DELAY)
                return
            }
            this.queue.shift()
            this.queuedBytes -= packet.length
            if (invalid || expired) this.errors.emit(new MultiplayerError(invalid ? 'BINARY_UNAVAILABLE' : 'RATE_LIMITED'))
        }
    }

    private clearQueue(): void {
        clearTimeout(this.retry)
        this.retry = undefined
        this.queue = []
        this.queuedBytes = 0
    }

    onMessage(callback: (message: MultiplayerMessage) => void): () => void { return this.messages.add(callback) }

    onMessageBytes(callback: (message: MultiplayerBytesMessage) => void): () => void { return this.bytesMessages.add(callback) }

    onPlayersChange(callback: (players: MultiplayerPlayer[]) => void): () => void {
        const unsubscribe = this.playersChanged.add(callback)
        callback(this.players)
        return unsubscribe
    }

    onRoomChange(callback: (room: MultiplayerRoom) => void): () => void {
        const unsubscribe = this.roomChanged.add(callback)
        callback(this)
        return unsubscribe
    }

    onStateChange(callback: (state: MultiplayerState) => void): () => void {
        const unsubscribe = this.stateChanged.add(callback)
        callback(this.currentState())
        return unsubscribe
    }

    onError(callback: (error: MultiplayerError) => void): () => void {
        const unsubscribe = this.errors.add(callback)
        if (this.sync?.error) callback(this.sync.error)
        return unsubscribe
    }

    onPing(callback: (roundTripMs: number) => void): () => void { return this.pings.add(callback) }

    setRoom(patch: MultiplayerRoomPatch): Promise<void> { return this.command('set_room', patch) }

    setPlayer(properties: MultiplayerProperties): Promise<void> { return this.command('set_player', { properties }) }

    leave(): Promise<void> {
        if (this.leaving) return this.leaving
        let resolve!: () => void
        let reject!: (error: unknown) => void
        const pending = new Promise<void>((onSuccess, onFailure) => { resolve = onSuccess; reject = onFailure })
        // Install the shared result before any synchronous observer can call leave again.
        this.leaving = pending
        this.closed = true
        this.generation += 1
        this.state = 'disconnected'
        this.clearQueue()
        this.controller.abort()
        this.sync?.dispose()
        clearInterval(this.controlTimer)
        clearInterval(this.pingTimer)
        this.native?.stop()
        this.rejectControls(new MultiplayerError('CANCELLED'))
        this.emitState()
        const leave = this.http?.request('/rooms/leave', { roomId: this.id }, this.session, uuid())
        Promise.resolve(leave)
            .then(() => {})
            .finally(() => {
                this.native?.stop()
                clearInterval(this.controlTimer)
                clearInterval(this.pingTimer)
                this.removed()
                this.messages.clear()
                this.bytesMessages.clear()
                this.playersChanged.clear()
                this.roomChanged.clear()
                this.stateChanged.clear()
                this.errors.clear()
                this.pings.clear()
            })
            .then(resolve, reject)
        return pending
    }

    abandon(): void {
        this.finish()
    }

    private requireConnected(): void {
        if (this.closed || this.state !== 'connected' || !this.native?.open) throw new MultiplayerError('NOT_CONNECTED')
    }

    private sendFrame(channel: string, message: Uint8Array): boolean {
        if (this.closed || this.state !== 'connected' || !this.native?.open
            || this.native.buffered > MAX_BUFFERED_BYTES || !this.budget.take(message.length)) return false
        this.native.sendBytes(channel, message)
        return true
    }

    private sendControl(channel: string, message: object): boolean {
        const now = Date.now()
        this.controlTokens = Math.min(4, this.controlTokens + (now - this.controlAt) / 500)
        this.controlAt = now
        if (this.closed || this.state !== 'connected' || !this.native?.open || this.controlTokens < 1) return false
        this.controlTokens -= 1
        this.native.send(channel, message)
        return true
    }

    private ping(): void {
        if (!this.closed && this.state === 'connected' && this.native && 'ping' in this.native) this.native.ping()
    }

    private currentState(): MultiplayerState {
        let syncState: MultiplayerState['syncState'] = this.isReady ? 'ready' : 'syncing'
        if (this.sync?.error) syncState = 'error'
        return {
            connectionState: this.state,
            syncState,
            isReady: this.isReady,
            isHost: this.isHost,
        }
    }

    private emitState(): void { this.stateChanged.emit(this.currentState()) }

    private receiveBytes(bytes: Uint8Array): void {
        try {
            const { header, payload } = unframe(bytes, this.headerLimit)
            if (header.v !== 1 || header.ownerEpoch !== this.ownerEpoch
                || typeof header.type !== 'string' || !header.type || new TextEncoder().encode(header.type).length > 64
                || !validId(header.from)) return
            const { type, from } = header
            if ('encoding' in header || 'bytesRevision' in header) {
                if (Object.keys(header).length !== 6 || header.encoding !== 'bytes'
                    || !this.profile?.bytes || header.bytesRevision !== this.profile.bytesRevision) return
                const data = new Uint8Array(payload)
                this.bytesMessages.emit({ type, from, data: data.slice() })
                this.messages.emit({ type, from, data })
            } else if (Object.keys(header).length === 4) {
                try {
                    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload)) as MultiplayerJson
                    this.messages.emit({ type, from, data })
                } catch { /* An opaque legacy payload without a binary marker is not a JSON message. */ }
            }
        } catch { this.finish(new MultiplayerError('PROTOCOL_VIOLATION')) }
    }

    private control(value: unknown): void {
        const envelope = value as { v?: number; event?: string; payload?: any } | null
        if (!envelope || envelope.v !== 1 || !envelope.payload) return
        const { payload, event } = envelope
        if (event === 'welcome') {
            if (!this.welcome) return
            try {
                const expected = this.assignment ?? this.reservation
                const host = !!this.assignment
                const next = profile(payload.multiplayer, host || !!this.session?.hosting, host)
                const room = payload.room as RoomMetadata
                const players = payload.players as MultiplayerPlayer[]
                if (payload.roomId !== this.id || payload.selfPlayerId !== this.playerId
                    || payload.ownerEpoch !== expected.ownerEpoch
                    || payload.connectionGeneration !== expected.connectionGeneration
                    || room.id !== this.id || !decimal(payload.revision) || !decimal(room.hostEpoch)
                    || !Array.isArray(players) || players.some((player) => player.id === this.playerId) === host
                    || (this.session && room.region !== this.session.region)) {
                    throw new MultiplayerError('PROTOCOL_VIOLATION')
                }
                if (next?.hosting === 'dedicated') {
                    if (!validId(room.hostPlayerId) || !positive(room.hostEpoch)
                        || room.syncStarted !== (next.syncMode === 'sync' && room.hostStatus === 'active')
                        || players.some((player) => player.id === room.hostPlayerId)
                        || !Number.isInteger(room.maxPlayers) || room.maxPlayers < 2 || room.maxPlayers > 100
                        || players.length > room.maxPlayers || room.creatorId === room.hostPlayerId
                        || (this.assignment && (this.playerId !== room.hostPlayerId
                            || room.maxPlayers !== window.playgamaLaunch?.group.maxPlayers
                            || next.syncMode !== window.playgamaLaunch?.syncMode))
                        || (room.hostStatus !== 'active' && !(this.assignment && room.hostStatus === 'preparing'))
                        || (this.everConnected && (this.syncMode !== next.syncMode
                            || this.ownerEpoch !== payload.ownerEpoch || this.hostPlayerId !== room.hostPlayerId
                            || this.metadata.hostEpoch !== room.hostEpoch))) {
                        throw new MultiplayerError('PROTOCOL_VIOLATION')
                    }
                }
                const code = invitation(payload.inviteCode)
                const region = this.http?.knownRegionOf(code)
                if (region && region !== this.session?.region) throw new MultiplayerError('PROTOCOL_VIOLATION')
                this.profile = next
                this.budget = new SendBudget(next?.limits)
            } catch {
                this.welcome.reject(new MultiplayerError('PROTOCOL_VIOLATION'))
                return
            }
            const welcome = payload as Welcome
            this.ownerEpoch = welcome.ownerEpoch
            this.revision = welcome.revision
            this.metadata = copy(welcome.room)
            this.members = copy(welcome.players)
            this.code = welcome.inviteCode
            this.state = 'connected'
            const pending = this.welcome
            this.welcome = undefined
            this.everConnected = true
            if (this.profile?.hosting === 'relay') {
                this.native?.send('control', {
                    v: 1,
                    command: 'capabilities',
                    requestId: uuid(),
                    payload: { roomId: this.id, ownerEpoch: this.ownerEpoch, bytes: true },
                })
            }
            pending.resolve()
            this.sync?.connected()
            this.playersChanged.emit(this.players)
            this.roomChanged.emit(this)
            this.emitState()
            return
        }
        if (this.assignment && payload.roomId === this.id && payload.ownerEpoch !== this.ownerEpoch) {
            this.finish(new MultiplayerError('ROOM_ENDED'))
            return
        }
        if (this.state !== 'connected' || payload.roomId !== this.id || payload.ownerEpoch !== this.ownerEpoch
            || !decimal(payload.revision)) return
        if (event === 'ack' || event === 'error') {
            const command = this.controls.get(payload.requestId)
            if (!command) return
            if (event === 'ack') {
                this.controls.delete(payload.requestId)
                command.resolve()
            } else if (payload.code === 'STALE_EPOCH') this.recover(true)
            else if (['RATE_LIMITED', 'COORDINATION_UNAVAILABLE', 'INTERNAL'].includes(payload.code)) {
                command.nextAt = Date.now() + Math.max(1000, payload.retryAfterMs || 0)
            } else {
                this.controls.delete(payload.requestId)
                command.reject(new MultiplayerError(payload.code, payload.message))
            }
            return
        }
        if (event === 'maintenance') { this.recover(true, payload.retryAfterMs); return }
        if (event === 'room_closed') { this.finish(new MultiplayerError('ROOM_ENDED', payload.reason)); return }
        if (event === 'relay_error') {
            this.errors.emit(new MultiplayerError(payload.code, payload.message, payload.retryAfterMs))
            return
        }
        if (BigInt(payload.revision) < BigInt(this.revision)) return
        this.revision = payload.revision
        if (this.syncMode) {
            const role = event === 'room_updated' ? payload.room : payload
            if (((event === 'host_changed' || event === 'room_updated')
                && (role?.hostPlayerId !== this.hostPlayerId || role?.hostEpoch !== this.metadata.hostEpoch
                    || !['preparing', 'active'].includes(role?.hostStatus)))
                || ((event === 'player_joined' || event === 'player_updated') && payload.player?.id === this.hostPlayerId)) {
                this.finish(new MultiplayerError('ROOM_ENDED'))
                return
            }
        }
        if (event === 'capabilities' && this.profile?.hosting === 'relay') {
            if (typeof payload.bytes !== 'boolean' || !positive(payload.bytesRevision)
                || BigInt(payload.bytesRevision) <= BigInt(this.profile.bytesRevision)) return
            this.profile.bytes = payload.bytes
            this.profile.bytesRevision = payload.bytesRevision
        } else if (event === 'host_changed') {
            if (!decimal(payload.hostEpoch)) { this.finish(new MultiplayerError('PROTOCOL_VIOLATION')); return }
            Object.assign(this.metadata, {
                hostPlayerId: payload.hostPlayerId,
                hostEpoch: payload.hostEpoch,
                hostStatus: payload.hostStatus,
                syncStarted: payload.syncStarted,
            })
            this.sync?.metadata()
            if (this.syncMode === 'raw') this.emitState()
            this.roomChanged.emit(this)
        } else if (event === 'room_updated') {
            this.metadata = copy(payload.room)
            this.sync?.metadata()
            if (this.syncMode === 'raw') this.emitState()
            this.roomChanged.emit(this)
        } else if (event === 'player_joined' || event === 'player_updated') {
            this.members = this.members.filter((player) => player.id !== payload.player.id)
            this.members.push(copy(payload.player))
            this.playersChanged.emit(this.players)
        } else if (event === 'player_left') {
            this.members = this.members.filter((player) => player.id !== payload.playerId)
            this.playersChanged.emit(this.players)
        }
    }

    private command(command: PendingCommand['command'], payload: object): Promise<void> {
        try {
            this.requireConnected()
            if (this.assignment) throw new MultiplayerError('FORBIDDEN')
            if (this.controls.size >= 32) throw new MultiplayerError('RATE_LIMITED')
            encodeJson(payload)
            if (command === 'set_room' && this.metadata.creatorId !== this.playerId) throw new MultiplayerError('FORBIDDEN')
        } catch (error) { return Promise.reject(error) }
        return new Promise((resolve, reject) => {
            this.controls.set(uuid(), {
                command, payload: copy(payload), resolve, reject, nextAt: 0, deadline: Date.now() + 120000,
            })
            this.flushControls()
        })
    }

    private flushControls(): void {
        this.controls.forEach((command, requestId) => {
            if (Date.now() >= command.deadline) {
                this.controls.delete(requestId)
                command.reject(new MultiplayerError('COMMAND_TIMEOUT'))
            } else if (this.state === 'connected' && command.nextAt <= Date.now()) {
                if (command.command === 'set_room' && this.metadata.creatorId !== this.playerId) {
                    this.controls.delete(requestId)
                    command.reject(new MultiplayerError('FORBIDDEN'))
                } else if (this.sendControl('control', {
                    v: 1,
                    command: command.command,
                    requestId,
                    payload: { roomId: this.id, ownerEpoch: this.ownerEpoch, ...command.payload },
                })) Object.assign(command, { nextAt: Date.now() + 1000 })
            }
        })
    }

    private recover(httpOnly = false, retryAfterMs = 0): void {
        if (this.closed || this.recovery || !this.everConnected) return
        // A page frozen (background tab, sleeping device) past the return window has lost the seat.
        if (this.native instanceof HostConnection) {
            this.finish(new MultiplayerError('ROOM_ENDED'))
            return
        }
        if (this.native && Date.now() - this.native.receivedAt > RETURN_WINDOW_MS) {
            this.finish(new MultiplayerError('SEAT_EXPIRED'))
            return
        }
        const token = this.native?.token
        const { reservation } = this
        this.clearQueue()
        this.native?.stop()
        this.state = 'reconnecting'
        this.sync?.disconnected()
        this.emitState()
        this.recovery = this.recoverLoop(reservation, httpOnly ? undefined : token, retryAfterMs)
            .catch((error) => {
                if (!this.closed) this.finish(error instanceof MultiplayerError ? error : new MultiplayerError('CONNECTION_LOST'))
            })
            .finally(() => { this.recovery = undefined })
    }

    private async recoverLoop(reservation: Reservation, token?: string, retryAfterMs = 0): Promise<void> {
        const { signal } = this.controller
        const deadline = Date.now() + 120000
        const nativeDeadline = Math.min(deadline, Date.now() + 20000)
        try {
            if (token) {
                while (Date.now() < nativeDeadline) {
                    await delay(500 + Math.random() * 250, signal, deadline)
                    if (Date.now() >= nativeDeadline) break
                    try {
                        await this.connect(reservation, token, Math.min(5000, remaining(nativeDeadline, signal)))
                        remaining(deadline, signal)
                        return
                    } catch (error) {
                        if (terminalAdmissionError(error)) throw error
                    }
                }
            }
            await delay(Math.max(Number(retryAfterMs) || 0, Math.random() * 2000), signal, deadline)
            await admit({
                http: this.http!,
                session: this.session!,
                path: '/rooms/rejoin',
                body: { roomId: this.id },
                deadline,
                signal,
                connect: (grant, timeoutMs) => this.connect(grant, undefined, timeoutMs),
            })
        } catch (error) {
            if (error instanceof MultiplayerError && error.code === 'NETWORK_TIMEOUT') {
                throw new MultiplayerError('RETURN_EXPIRED')
            }
            throw error
        }
    }

    private rejectControls(error: MultiplayerError): void {
        this.controls.forEach((command) => command.reject(error))
        this.controls.clear()
    }

    private finish(error?: MultiplayerError): void {
        if (this.closed) return
        this.closed = true
        this.state = 'disconnected'
        this.generation += 1
        this.clearQueue()
        this.controller.abort()
        this.native?.stop()
        this.sync?.disconnected()
        clearInterval(this.controlTimer)
        clearInterval(this.pingTimer)
        this.rejectControls(error || new MultiplayerError('CANCELLED'))
        this.removed()
        this.emitState()
        if (error) this.errors.emit(error)
    }
}
