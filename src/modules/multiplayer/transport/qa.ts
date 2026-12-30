import { MultiplayerError } from './types'
import { uuid } from './protocol'

declare const DEDICATED_QA_ORIGIN: string
declare const DEDICATED_API_BASE: string

// Only the platform build selects the audience and destination of a QA proof.
export function qaEndpoint(apiBase?: string): string {
    if (!DEDICATED_API_BASE || (apiBase !== undefined && apiBase !== DEDICATED_API_BASE)
        || !DEDICATED_QA_ORIGIN || new URL(DEDICATED_QA_ORIGIN).origin !== DEDICATED_QA_ORIGIN
        || !DEDICATED_QA_ORIGIN.startsWith('https://') || !DEDICATED_API_BASE.startsWith('https://')) {
        throw new MultiplayerError('INVALID_CONFIG')
    }
    return DEDICATED_API_BASE
}

export function requestTicket(): Promise<string> {
    const { parent } = window
    if (parent === window) throw new MultiplayerError('UNAUTHORIZED')
    const nonce = uuid()
    return new Promise((resolve, reject) => {
        function finish(ticket?: string): void {
            clearTimeout(timer)
            window.removeEventListener('message', receive)
            if (ticket) resolve(ticket)
            else reject(new MultiplayerError('UNAUTHORIZED'))
        }
        function receive({ source, origin, data }: MessageEvent): void {
            if (source !== parent || origin !== DEDICATED_QA_ORIGIN
                || data?.type !== 'playgama:dedicated:ticket' || data.nonce !== nonce) return
            finish(!data.error && typeof data.ticket === 'string' ? data.ticket : undefined)
        }
        const timer = setTimeout(finish, 5000)
        window.addEventListener('message', receive)
        try {
            parent.postMessage({ type: 'playgama:dedicated:request', nonce }, DEDICATED_QA_ORIGIN)
        } catch { finish() }
    })
}
