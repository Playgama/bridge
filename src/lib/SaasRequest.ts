/*
 * This file is part of Playgama Bridge.
 *
 * Playgama Bridge is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Lesser General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * any later version.
 *
 * Playgama Bridge is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with Playgama Bridge. If not, see <https://www.gnu.org/licenses/>.
 */

import type { JsonValue } from '../utils'
import bridgeConfig from './bridge-config'
import { getApiOrigin } from './apiOrigin'
import SaasRequestError from './SaasRequestError'

const SAAS_PATH = '/api/bridge/v1'

export interface SaasBridgeLike {
    playerId?: string | null
    playerToken?: string | null
    platformId: string
}

export interface SaasRequestApi {
    get<T = unknown>(url: string): Promise<T>
    post<T = unknown>(url: string, data: JsonValue): Promise<T>
}

export default class SaasRequest {
    get baseUrl(): string {
        return bridgeConfig.getValues().saas?.baseUrl || `${getApiOrigin()}${SAAS_PATH}`
    }

    get xHeaders(): Record<string, string> {
        const headers: Record<string, string> = {
            'x-player-id': this.#bridge.playerId || '',
            'x-platform-id': this.#bridge.platformId,
            'x-public-token': bridgeConfig.getValues().saas?.publicToken || '',
        }

        // Sent only when present: the SaaS treats an empty token as a failed proof
        const { playerToken } = this.#bridge
        if (playerToken) {
            headers['x-player-token'] = playerToken
        }

        return headers
    }

    #bridge: SaasBridgeLike

    constructor(bridge: SaasBridgeLike) {
        this.#bridge = bridge
    }

    get<T = unknown>(url: string): Promise<T> {
        return this.#request<T>(url, { method: 'GET' })
    }

    post<T = unknown>(url: string, data: JsonValue): Promise<T> {
        return this.#request<T>(url, { method: 'POST', body: JSON.stringify(data) })
    }

    // Non-2xx responses reject, so callers never receive an error body as a result.
    async #request<T>(url: string, init: RequestInit): Promise<T> {
        const response = await fetch(`${this.baseUrl}/${url}`, {
            ...init,
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', ...this.xHeaders },
        })

        if (!response.ok) {
            throw new SaasRequestError(response.status)
        }

        return response.json() as Promise<T>
    }
}
