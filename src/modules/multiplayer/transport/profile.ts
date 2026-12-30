import { MultiplayerError } from './types'

export const classic = {
    syncHz: 10, packetsPerSecond: 50, packetBurst: 30, bytesPerSecond: 65536, byteBurst: 71680, maxPayload: 65536,
}

const maximum = {
    syncHz: 100,
    packetsPerSecond: 12000,
    packetBurst: 12000,
    bytesPerSecond: 33554432,
    byteBurst: 33554432,
    maxPayload: 65536,
}

export interface Profile {
    v: 1
    hosting: 'relay' | 'dedicated'
    role: 'player' | 'host'
    syncMode?: 'raw' | 'sync'
    bytes: boolean
    bytesRevision: string
    limits: typeof classic
}

export const positive = (value: unknown): value is string => typeof value === 'string' && /^[1-9]\d*$/.test(value)

export function profile(value: Profile | undefined, dedicated: boolean, host = false): Profile | undefined {
    if (!dedicated && value === undefined) return undefined
    const ceiling = dedicated ? maximum : classic
    const keys = Object.keys(ceiling) as Array<keyof typeof classic>
    const validLimits = value?.limits && keys.every((key) => {
        const n = value.limits[key]
        return Number.isInteger(n) && n >= 1 && n <= ceiling[key]
    })
    if (!value || value.v !== 1 || value.hosting !== (dedicated ? 'dedicated' : 'relay')
        || value.role !== (host ? 'host' : 'player') || value.bytes !== dedicated || !positive(value.bytesRevision)
        || (dedicated ? !['raw', 'sync'].includes(value.syncMode!) : value.syncMode !== undefined)
        || !validLimits) throw new MultiplayerError('PROTOCOL_VIOLATION')
    return value
}
