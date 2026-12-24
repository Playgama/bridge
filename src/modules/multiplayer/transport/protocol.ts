import { classic, type Profile } from './profile'
import { MultiplayerError } from './types'
import type { JsonValue } from '../../../utils/json'
import type {
    MultiplayerConfig, MultiplayerPlayer, MultiplayerProperties, MultiplayerRegion,
} from './types'

export interface Session {
    hosting?: 'dedicated'
    sessionId: string
    sessionToken: string
    expiresAt: string
    region: MultiplayerRegion
    apiBase: string
    protocolVersion: 1
    refreshedAt?: number
}

export interface HostMetadata {
    hostPlayerId: string | null
    hostEpoch: string
    hostStatus: 'none' | 'preparing' | 'active' | 'waiting'
    syncStarted: boolean
}

export interface RoomMetadata extends HostMetadata {
    id: string
    creatorId: string
    region: MultiplayerRegion
    gameVersion: string
    maxPlayers: number
    isOpen: boolean
    isVisible: boolean
    properties: MultiplayerProperties
}

export interface Reservation {
    roomId: string
    playerId: string
    region: MultiplayerRegion
    ownerEpoch: string
    connectionGeneration: string
    expiresAt: string
    colyseus: {
        name: string
        roomId: string
        processId: string
        sessionId: string
        publicAddress: string
        [field: string]: unknown
    }
}

export type Admission = {
    status: 'grant'
    operationId: string
    created: boolean
    reservation: Reservation
} | {
    status: 'admitted'
    operationId: string
    roomId: string
    playerId: string
} | {
    status: 'pending'
    operationId: string
    retryAfterMs: number
}

export interface Welcome {
    multiplayer?: Profile
    roomId: string
    ownerEpoch: string
    revision: string
    selfPlayerId: string
    connectionGeneration: string
    room: RoomMetadata
    players: MultiplayerPlayer[]
    inviteCode: string
}

export const uuid = (): string => crypto.randomUUID()
export const decimal = (value: unknown): value is string => typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value)

// Invite code: 8 chars, the first one is the prefix of the room's region.
export const INVITE_CODE_PATTERN = /^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{8}$/

// Built-in invite prefixes, so a code of these regions needs no GET /regions.
export const INVITE_PREFIX_REGIONS: Readonly<Record<string, MultiplayerRegion>> = { K: 'eu', R: 'us', X: 'ap' }

// Normalized invite code; its region comes from the prefix, see HttpClient.regionOf().
export function invitation(input: string): string {
    if (typeof input !== 'string' || input.length > 64 || [...input].some((char) => char.charCodeAt(0) > 127)) {
        throw new MultiplayerError('INVALID_REQUEST', 'Invalid invitation code')
    }
    const code = input.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '').toUpperCase()
    if (!INVITE_CODE_PATTERN.test(code)) {
        throw new MultiplayerError('INVALID_REQUEST', 'Invalid invitation code')
    }
    return code
}

export function validateConfig(config: MultiplayerConfig): void {
    const url = new URL(config.apiBase)
    if (!config.appToken || url.username || url.password || url.search || url.hash
        || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
        throw new MultiplayerError('INVALID_CONFIG', 'Multiplayer requires an explicit HTTPS facade and public app token')
    }
}

function validateJson(value: unknown, objectOnly = false): asserts value is JsonValue {
    const seen = new Set<object>()
    const visit = (item: unknown, depth: number): void => {
        if (depth > 64) throw new MultiplayerError('SYNC_STATE_INVALID', 'JSON nesting exceeds 64')
        if (item === null || typeof item === 'string' || typeof item === 'boolean') return
        if (typeof item === 'number' && Number.isFinite(item)) return
        if (typeof item !== 'object' || !item || seen.has(item)
            || (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype
                && Object.getPrototypeOf(item) !== null)) {
            throw new MultiplayerError('SYNC_STATE_INVALID', 'State must contain only plain JSON values')
        }
        seen.add(item)
        if (Reflect.ownKeys(item).some((key) => typeof key === 'symbol')) {
            throw new MultiplayerError('SYNC_STATE_INVALID', 'Symbol keys are not JSON')
        }
        if (Array.isArray(item)) {
            for (let i = 0; i < item.length; i++) visit(item[i], depth + 1)
        } else {
            Object.values(item).forEach((child) => visit(child, depth + 1))
        }
        seen.delete(item)
    }
    if (objectOnly && (!value || typeof value !== 'object' || Array.isArray(value))) {
        throw new MultiplayerError('SYNC_STATE_INVALID', 'getState must return a JSON object')
    }
    visit(value, 0)
}

export function encodeJson(value: unknown, objectOnly = false): Uint8Array {
    validateJson(value, objectOnly)
    const bytes = new TextEncoder().encode(JSON.stringify(value))
    if (bytes.length > 65536) throw new MultiplayerError('SYNC_STATE_TOO_LARGE', 'JSON payload exceeds 65536 bytes')
    return bytes
}

export function decodeJson(bytes: Uint8Array, objectOnly = false): JsonValue {
    if (bytes.length > 65536) throw new MultiplayerError('SYNC_STATE_TOO_LARGE', 'JSON payload exceeds 65536 bytes')
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    validateJson(value, objectOnly)
    return value
}

export function frame(header: object, payload: Uint8Array, headerLimit = 2048): Uint8Array {
    const json = new TextEncoder().encode(JSON.stringify(header))
    if (json.length > headerLimit || payload.length > 65536) {
        throw new MultiplayerError('INVALID_REQUEST', 'Packet exceeds limits')
    }
    const result = new Uint8Array(4 + json.length + payload.length)
    new DataView(result.buffer).setUint32(0, json.length, false)
    result.set(json, 4)
    result.set(payload, 4 + json.length)
    return result
}

export function unframe(bytes: Uint8Array, headerLimit = 2048): { header: Record<string, unknown>; payload: Uint8Array } {
    if (bytes.length < 4) throw new MultiplayerError('PROTOCOL_VIOLATION', 'Truncated frame')
    const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false)
    if (length > headerLimit || bytes.length < 4 + length || bytes.length - 4 - length > 65536) {
        throw new MultiplayerError('PROTOCOL_VIOLATION', 'Invalid frame length')
    }
    const header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(4, 4 + length)))
    if (!header || typeof header !== 'object' || Array.isArray(header)) throw new MultiplayerError('PROTOCOL_VIOLATION')
    return { header, payload: bytes.subarray(4 + length) }
}

/**
 * Socket buffer that still accepts frames. The browser empties it only after the current task,
 * so frames sent together must fit; SendBudget limits the rate.
 */
export const MAX_BUFFERED_BYTES = 64 * 1024

// Relay and snapshots share both token buckets, including framing.
export class SendBudget {
    private bytes: number

    private packets: number

    private at = performance.now()

    constructor(readonly limits = classic) {
        this.bytes = limits.byteBurst
        this.packets = limits.packetBurst
    }

    take(size: number): boolean {
        const now = performance.now()
        const seconds = Math.max(0, now - this.at) / 1000
        this.at = now
        this.bytes = Math.min(this.limits.byteBurst, this.bytes + seconds * this.limits.bytesPerSecond)
        this.packets = Math.min(this.limits.packetBurst, this.packets + seconds * this.limits.packetsPerSecond)
        if (this.bytes < size || this.packets < 1) return false
        this.bytes -= size
        this.packets -= 1
        return true
    }
}

/** First byte of a room server frame (Colyseus 0.17 wire protocol). */
export const ROOM_FRAME = {
    JOIN_ROOM: 10,
    ERROR: 11,
    LEAVE_ROOM: 12,
    ROOM_DATA: 13,
    ROOM_DATA_BYTES: 17,
    PING: 18,
} as const

/** Round-trip time probe interval while connected. */
export const PING_INTERVAL_MS = 5000

/** How long the server keeps the seat of a dropped player: the return window. */
export const RETURN_WINDOW_MS = 120000

/** Room server close codes the transport reacts to. */
export const ROOM_CLOSE_CODE = {
    SERVER_SHUTDOWN: 4001,
    MAY_TRY_RECONNECT: 4010,
    REJOIN: 4410,
    REPLACED: 4401,
    ROOM_ENDED: 4402,
    UNAUTHORIZED: 4403,
    PROTOCOL_VIOLATION: 4420,
} as const
