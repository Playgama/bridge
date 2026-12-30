/* eslint-disable no-await-in-loop -- Retries must preserve one sequential operation. */
import { requestTicket } from './qa'
import { MultiplayerError } from './types'
import type { MultiplayerConfig, MultiplayerRegion, MultiplayerRegionList } from './types'
import { INVITE_PREFIX_REGIONS, validateConfig } from './protocol'
import type { Session } from './protocol'

export const remaining = (deadline: number, signal?: AbortSignal): number => {
    if (signal?.aborted) throw new MultiplayerError('CANCELLED')
    const time = deadline - Date.now()
    if (time <= 0) throw new MultiplayerError('NETWORK_TIMEOUT')
    return time
}

export const delay = (ms: number, signal?: AbortSignal, deadline = Infinity): Promise<void> => new Promise((resolve, reject) => {
    const time = remaining(deadline, signal)
    const abort = (): void => {
        clearTimeout(timer)
        reject(new MultiplayerError('CANCELLED'))
    }
    const timer = setTimeout(() => {
        signal?.removeEventListener('abort', abort)
        try { remaining(deadline, signal); resolve() } catch (error) { reject(error) }
    }, Math.min(ms, time))
    signal?.addEventListener('abort', abort, { once: true })
})

export default class HttpClient {
    private config: MultiplayerConfig

    private headers: () => Record<string, string>

    private sessions = new Map<MultiplayerRegion, Session>()

    private pending = new Map<string, Promise<Session>>()

    private refreshing = new Map<Session, Promise<void>>()

    private selectedRegion?: MultiplayerRegion

    private refreshTimers = new Map<Session, ReturnType<typeof setTimeout>>()

    // Invite prefix -> region: the built-in ones, then the backend list once it is loaded.
    private prefixes = new Map<string, MultiplayerRegion>(Object.entries(INVITE_PREFIX_REGIONS))

    // GET /regions, loaded at most once per page (a failed load is retried).
    private regionList?: Promise<MultiplayerRegionList>

    // Region of new sessions: the chosen one, else the one the backend picked for the first session.
    get region(): MultiplayerRegion | undefined {
        return this.selectedRegion
    }

    constructor(config: MultiplayerConfig, headers: () => Record<string, string>) {
        validateConfig(config)
        this.config = { ...config, apiBase: config.apiBase.replace(/\/+$/, '') }
        this.headers = headers
        this.selectedRegion = config.region
        if (!config.dedicated && !this.selectedRegion) {
            try {
                const selected = sessionStorage.getItem(this.selectionKey())
                if (selected) this.selectedRegion = selected
            } catch { /* Storage is optional. */ }
        }
        // Refreshing never replaces a handle's session or returns its old membership under a new identity.
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    this.sessions.forEach((session) => { this.refresh(session).catch(() => {}) })
                }
            })
        }
    }

    selectRegion(region: MultiplayerRegion): void {
        this.selectedRegion = region
        if (this.config.dedicated) return
        try { sessionStorage.setItem(this.selectionKey(), region) } catch { /* Storage is optional. */ }
    }

    regions(): Promise<MultiplayerRegionList> {
        this.regionList ??= this.request<MultiplayerRegionList>('/regions')
            .then((list) => {
                if (!list || !Array.isArray(list.regions)) {
                    throw new MultiplayerError('PROTOCOL_VIOLATION', 'Invalid region list response')
                }
                list.regions.forEach(({ id, invitePrefix }) => this.prefixes.set(invitePrefix, id))
                return list
            })
            .catch((error) => {
                this.regionList = undefined
                throw error
            })
        return this.regionList
    }

    // Region of a known invite prefix, without a request.
    knownRegionOf(code: string): MultiplayerRegion | undefined {
        return this.prefixes.get(code[0])
    }

    // Region of an invite code; an unknown prefix loads the backend list.
    async regionOf(code: string): Promise<MultiplayerRegion> {
        const known = this.knownRegionOf(code)
        if (known) return known
        await this.regions()
        const region = this.knownRegionOf(code)
        if (!region) throw new MultiplayerError('ROOM_NOT_FOUND', 'Unknown invitation code region')
        return region
    }

    async session(region = this.selectedRegion): Promise<Session> {
        if (region) {
            const existing = this.sessions.get(region) || this.restore(region)
            if (existing?.hosting && Date.parse(existing.expiresAt) <= Date.now()) this.forget(existing)
            if (existing && Date.parse(existing.expiresAt) > Date.now()) {
                if (Date.now() - (existing.refreshedAt || 0) >= 12 * 3600 * 1000) await this.refresh(existing)
                return existing
            }
        }
        const key = region || 'default'
        let pending = this.pending.get(key)
        if (!pending) {
            pending = this.createSession(region).finally(() => this.pending.delete(key))
            this.pending.set(key, pending)
        }
        return pending
    }

    async request<T>(
        path: string,
        body?: unknown,
        session?: Session,
        key?: string,
        signal?: AbortSignal,
        until?: number,
        entry?: { posts: number },
    ): Promise<T> {
        const deadline = until ?? Date.now() + 120000
        const serialized = body === undefined ? undefined : JSON.stringify(body)
        if (serialized && new TextEncoder().encode(serialized).length > 16384) {
            throw new MultiplayerError('INVALID_REQUEST', 'Request exceeds 16384 bytes')
        }
        let attempt = 0
        while (true) {
            if (entry && entry.posts >= 46) throw new MultiplayerError('NETWORK_TIMEOUT')
            const ticket = this.config.dedicated && path === '/sessions' ? await requestTicket() : undefined
            const time = remaining(deadline, signal)
            if (session && Date.parse(session.expiresAt) <= Date.now()) throw new MultiplayerError('UNAUTHORIZED')
            const controller = new AbortController()
            const abort = (): void => controller.abort()
            signal?.addEventListener('abort', abort, { once: true })
            const timeout = setTimeout(abort, Math.min(10000, time))
            let retryAfter = 0
            try {
                const interrupted = new Promise<never>((_, reject) => {
                    controller.signal.addEventListener('abort', () => reject(new Error()), { once: true })
                })
                if (entry) Object.assign(entry, { posts: entry.posts + 1 })
                const response = await Promise.race([interrupted, fetch(`${session?.apiBase || this.config.apiBase}${path}`, {
                    method: serialized === undefined ? 'GET' : 'POST',
                    credentials: 'omit',
                    ...(this.config.dedicated ? { redirect: 'error' } : {}),
                    headers: {
                        ...(this.config.dedicated ? { 'x-platform-id': 'qa_tool' } : this.headers()),
                        ...(ticket ? { 'x-dedicated-ticket': ticket } : {}),
                        'Content-Type': 'application/json',
                        'x-public-token': this.config.appToken,
                        ...(session ? { Authorization: `Bearer ${session.sessionToken}` } : {}),
                        ...(key ? { 'Idempotency-Key': key } : {}),
                    },
                    body: serialized,
                    signal: controller.signal,
                })])
                const retryHeader = response.headers.get('Retry-After')
                if (retryHeader) {
                    retryAfter = /^\d+(\.\d+)?$/.test(retryHeader)
                        ? Number(retryHeader) * 1000 : Math.max(0, Date.parse(retryHeader) - Date.now())
                }
                const result = await Promise.race([interrupted, response.json()])
                remaining(deadline, signal)
                if (this.config.dedicated && session && [401, 403].includes(response.status)) {
                    this.forget(session)
                }
                if (response.ok && response.status !== 202 && result.status !== 'pending') return result as T
                if (response.status === 202 && result.status === 'pending') {
                    retryAfter = Math.max(retryAfter, Number(result.retryAfterMs ?? 1000))
                } else if (response.status === 429 || response.status >= 500) {
                    retryAfter = Math.max(retryAfter, Number(result.error?.retryAfterMs) || 0)
                } else {
                    throw new MultiplayerError(result.error?.code || 'HTTP_ERROR', result.error?.message)
                }
            } catch (error) {
                if (error instanceof MultiplayerError) throw error
                if (signal?.aborted) throw new MultiplayerError('CANCELLED')
                // A lost response keeps the serialized body, regional session and UUID unchanged.
            } finally {
                clearTimeout(timeout)
                signal?.removeEventListener('abort', abort)
            }
            if (entry && entry.posts >= 46) throw new MultiplayerError('NETWORK_TIMEOUT')
            const backoff = Math.min(5000, 500 * (2 ** Math.min(attempt, 4)))
            attempt += 1
            const wait = entry ? Math.min(backoff, 750) + Math.random() * 250 : backoff + Math.random() * 250
            await delay(Math.max(Number.isFinite(retryAfter) ? retryAfter : 1000, wait), signal, deadline)
        }
    }

    refresh(session: Session): Promise<void> {
        let pending = this.refreshing.get(session)
        if (!pending) {
            pending = this.request<{ sessionId: string; expiresAt: string }>('/sessions/refresh', {}, session)
                .then((result) => {
                    if (session.hosting && this.sessions.get(session.region) !== session) return
                    if (result.sessionId !== session.sessionId) throw new MultiplayerError('PROTOCOL_VIOLATION')
                    Object.assign(session, { expiresAt: result.expiresAt, refreshedAt: Date.now() })
                    this.persist(session)
                    this.scheduleRefresh(session)
                })
                .finally(() => this.refreshing.delete(session))
            this.refreshing.set(session, pending)
        }
        return pending
    }

    private storageKey(region: MultiplayerRegion): string {
        return `playgama.multiplayer.v1:${JSON.stringify([
            this.config.apiBase, this.config.appToken, region,
        ])}`
    }

    private selectionKey(): string {
        return `${this.storageKey('eu')}:selected-region`
    }

    private scheduleRefresh(session: Session, retryAfterMs?: number): void {
        clearTimeout(this.refreshTimers.get(session))
        const timer = setTimeout(() => {
            this.refreshTimers.delete(session)
            this.refresh(session).catch((error) => {
                // A foreground WSS-only game must recover refresh after a facade outage.
                // Keep the same identity and stop retrying revoked/expired sessions.
                if (error instanceof MultiplayerError && error.code === 'NETWORK_TIMEOUT'
                    && Date.parse(session.expiresAt) > Date.now()) this.scheduleRefresh(session, 60000)
            })
        }, retryAfterMs ?? Math.max(1000, (session.refreshedAt || Date.now()) + 12 * 3600 * 1000 - Date.now()))
        timer.unref?.()
        this.refreshTimers.set(session, timer)
    }

    private forget(session: Session): void {
        if (this.sessions.get(session.region) === session) this.sessions.delete(session.region)
        clearTimeout(this.refreshTimers.get(session))
        this.refreshTimers.delete(session)
        Object.assign(session, { expiresAt: new Date(0).toISOString() })
    }

    private restore(region: MultiplayerRegion): Session | undefined {
        if (this.config.dedicated) return undefined
        try {
            const saved = sessionStorage.getItem(this.storageKey(region))
            if (!saved) return undefined
            const session = JSON.parse(saved) as Session
            this.validateSession(session, region)
            if (Date.parse(session.expiresAt) <= Date.now()) return undefined
            this.sessions.set(region, session)
            this.scheduleRefresh(session)
            return session
        } catch {
            return undefined
        }
    }

    private persist(session: Session): void {
        if (this.config.dedicated) return
        try { sessionStorage.setItem(this.storageKey(session.region), JSON.stringify(session)) } catch { /* Memory-only works. */ }
    }

    private validateSession(session: Session, region?: MultiplayerRegion): void {
        const endpoint = new URL(session.apiBase)
        const root = new URL(this.config.apiBase)
        if (session.hosting !== (this.config.dedicated ? 'dedicated' : undefined)
            || session.protocolVersion !== 1 || !session.sessionId || !session.sessionToken
            || typeof session.region !== 'string' || !session.region || (region && session.region !== region)
            || !Number.isFinite(Date.parse(session.expiresAt))
            || endpoint.origin !== root.origin
            || endpoint.pathname !== `${root.pathname}/regions/${session.region}`
            || endpoint.search || endpoint.hash || endpoint.username || endpoint.password) {
            throw new MultiplayerError('PROTOCOL_VIOLATION', 'Invalid regional session response')
        }
    }

    private async createSession(region?: MultiplayerRegion): Promise<Session> {
        const incoming = await this.request<Session>('/sessions', {
            ...(this.config.dedicated ? { hosting: 'dedicated' } : {}), region,
        })
        this.validateSession(incoming, region)
        // Default-region and invite-region creation may race. Select one identity BEFORE any room POST.
        const established = this.sessions.get(incoming.region) || this.restore(incoming.region)
        const selected = established && Date.parse(established.expiresAt) > Date.now() ? established : incoming
        selected.refreshedAt ??= Date.now()
        this.sessions.set(selected.region, selected)
        if (!region) this.selectRegion(selected.region)
        this.persist(selected)
        this.scheduleRefresh(selected)
        return selected
    }
}
