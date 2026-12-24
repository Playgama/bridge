import type { NativeEvents } from './NativeConnection'
import { positive } from './profile'
import { ROOM_CLOSE_CODE } from './protocol'
import { MultiplayerError } from './types'

export interface Assignment {
    roomId: string
    hostId: string
    ownerEpoch: string
    connectionGeneration: string
}

export const validId = (id: unknown): id is string => typeof id === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)

const used = new WeakSet<MessagePort>()

export default class HostConnection {
    readonly buffered = 0

    open = false

    private port?: MessagePort

    async connect(events: NativeEvents, assign: (value: Assignment) => void): Promise<void> {
        const { playgamaHostPort: port, playgamaLaunch: launch } = window
        const group = launch?.group
        if (!port || typeof MessagePort === 'undefined' || !(port instanceof MessagePort) || used.has(port)
            || launch?.role !== 'host' || !group || !Number.isInteger(group.maxPlayers)
            || group.maxPlayers < 2 || group.maxPlayers > 100 || !group.properties
            || typeof group.properties !== 'object' || Array.isArray(group.properties)
            || !['raw', 'sync'].includes(launch.syncMode)) throw new MultiplayerError('UNAUTHORIZED')
        used.add(port)
        this.port = port
        const closed = (): void => events.closed(ROOM_CLOSE_CODE.ROOM_ENDED)
        port.onmessageerror = closed
        port.addEventListener('close', closed)
        port.onmessage = ({ data: message }) => {
            if (!message || (message.v === 1 && message.closed)) return closed()
            const { assignment, channel, data } = message
            if (!this.open) {
                if (message.v !== 1 || !assignment || !validId(assignment.roomId) || !validId(assignment.hostId)
                    || !positive(assignment.ownerEpoch) || !positive(assignment.connectionGeneration)) return closed()
                assign(assignment)
                this.open = true
            } else if (channel === 'control' && data && typeof data === 'object') events.control(data)
            else if (channel === 'sync_control' && data && typeof data === 'object') events.syncControl(data)
            else if (channel === 'relay' && data instanceof Uint8Array) events.relay(data)
            else if (channel === 'sync_state' && data instanceof Uint8Array) events.snapshot(data)
            else closed()
            return undefined
        }
        port.postMessage({ v: 1, open: true })
    }

    send(channel: string, data: object): void {
        this.port?.postMessage({ channel, data })
    }

    sendBytes(channel: string, data: Uint8Array): void {
        this.send(channel, data)
    }

    stop(): void {
        this.open = false
        if (this.port) {
            this.port.onmessage = null
            this.port.onmessageerror = null
            this.port.close()
            this.port = undefined
        }
    }
}
