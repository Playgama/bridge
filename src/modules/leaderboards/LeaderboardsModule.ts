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

import ModuleBase, { type PlatformBridgeLike } from '../ModuleBase'
import type { PlatformId } from '../platform/constants'
import { MODULE_NAME } from '../../constants'
import {
    LEADERBOARD_TYPE,
    LEADERBOARD_PERIOD,
    LEADERBOARD_SAAS_NOT_FOUND_MESSAGE,
    LEADERBOARD_SAAS_FAILED_MESSAGE,
    type LeaderboardType,
} from './constants'
import type { LeaderboardEntriesOptions, LeaderboardEntry } from './types'
import bridgeConfig from '../../lib/bridge-config'
import SaasRequest, { type SaasBridgeLike } from '../../lib/SaasRequest'
import SaasRequestError from '../../lib/SaasRequestError'
import logger from '../../lib/logger'
import errorTracker from '../analytics/ErrorTracker'

export interface LeaderboardMapping {
    id: string
    isMain?: boolean
    [platform: string]: string | boolean | undefined
}

export interface LeaderboardsBridgeOptions {
    leaderboards?: LeaderboardMapping[]
    [key: string]: unknown
}

export interface LeaderboardsBridgeContract extends PlatformBridgeLike {
    platformId: PlatformId
    playerId: string | null
    playerName: string | null
    playerPhotos: string[]
    leaderboardsType: LeaderboardType
    options: LeaderboardsBridgeOptions
    leaderboardsSetScore(id: string | null | undefined, score: number, isMain: boolean): Promise<unknown>
    leaderboardsGetEntries(id: string | null | undefined): Promise<unknown>
    leaderboardsShowNativePopup(id: string | null | undefined): Promise<unknown>
}

class LeaderboardsModule extends ModuleBase<LeaderboardsBridgeContract> {
    get type(): LeaderboardType {
        return this.#saas ? LEADERBOARD_TYPE.IN_GAME : this._platformBridge.leaderboardsType
    }

    // SaaS request client; set during initialize() when the active platform is
    // configured to use the SaaS (in-game) leaderboards backend.
    #saas: SaasRequest | null = null

    initialize(platformBridge: LeaderboardsBridgeContract): this {
        super.initialize(platformBridge)
        if (this._isSaas(MODULE_NAME.LEADERBOARDS)) {
            this.#saas = new SaasRequest(platformBridge as unknown as SaasBridgeLike)
        }
        return this
    }

    setScore(rawId: string, score: number): Promise<unknown> {
        const id = this.#normalizeId(rawId)

        if (this.type === LEADERBOARD_TYPE.NOT_AVAILABLE) {
            return Promise.reject()
        }

        if (this.#saas) {
            // Skip the SaaS request when there is no player identity to attribute the score to.
            if (!this._platformBridge.playerId) {
                return Promise.reject()
            }

            return this.#saas.post(`leaderboards/${id}`, { score })
                .catch((error: unknown) => this.#handleSaasError(id, error))
        }

        const modifiedId = this._getPlatformLeaderboardId(id)
        const isMain = this.#getIsMain(id)

        return this._platformBridge.leaderboardsSetScore(modifiedId, score, isMain)
    }

    // `options.period` picks the standing to read; only SaaS leaderboards have
    // periods other than permanent.
    getEntries(rawId: string, options?: LeaderboardEntriesOptions): Promise<LeaderboardEntry[]> {
        const id = this.#normalizeId(rawId)

        if (this.type !== LEADERBOARD_TYPE.IN_GAME) {
            return Promise.reject()
        }

        const period = options?.period ?? LEADERBOARD_PERIOD.PERMANENT
        if (!Object.values(LEADERBOARD_PERIOD).includes(period)) {
            return Promise.reject()
        }

        if (this.#saas) {
            const query = period === LEADERBOARD_PERIOD.PERMANENT ? '' : `?period=${period}`
            return this.#saas.get<LeaderboardEntry[]>(`leaderboards/${id}${query}`)
                .then((entries) => this.#applyLocalPlayer(entries))
                .catch((error: unknown) => this.#handleSaasError(id, error))
        }

        if (period !== LEADERBOARD_PERIOD.PERMANENT) {
            return Promise.reject()
        }

        const modifiedId = this._getPlatformLeaderboardId(id)

        return this._platformBridge.leaderboardsGetEntries(modifiedId)
            .then((entries) => this.#applyLocalPlayer(entries as LeaderboardEntry[]))
    }

    showNativePopup(rawId: string): Promise<unknown> {
        const id = this.#normalizeId(rawId)

        if (this._platformBridge.leaderboardsType !== LEADERBOARD_TYPE.NATIVE_POPUP) {
            return Promise.reject()
        }

        const modifiedId = this._getPlatformLeaderboardId(id)
        return this._platformBridge.leaderboardsShowNativePopup(modifiedId)
    }

    protected _getPlatformLeaderboardId(id: string | null | undefined): string | null | undefined {
        if (!id) {
            return id
        }

        const { leaderboards } = bridgeConfig.getValues()
        if (!leaderboards) {
            return id
        }

        const leaderboard = leaderboards.find((p) => p.id === id)
        if (!leaderboard) {
            return id
        }

        const platformValue = leaderboard[this._platformBridge.platformId]
        if (typeof platformValue === 'string' && platformValue) {
            return platformValue
        }

        return id
    }

    // The local player's entry shows the current player module name and avatar, so the
    // leaderboard never disagrees with the rest of the game.
    #applyLocalPlayer(entries: LeaderboardEntry[]): LeaderboardEntry[] {
        const { playerId, playerName, playerPhotos } = this._platformBridge
        if (!playerId || !Array.isArray(entries)) {
            return entries
        }

        return entries.map((entry) => (entry && String(entry.id) === playerId
            ? { ...entry, name: playerName || entry.name, photo: playerPhotos[0] ?? null }
            : entry))
    }

    // Logs the failure and reports it to the game error tracker, then keeps the promise rejected
    #handleSaasError(id: string, error: unknown): never {
        if (error instanceof SaasRequestError) {
            const template = error.status === 404 ? LEADERBOARD_SAAS_NOT_FOUND_MESSAGE : LEADERBOARD_SAAS_FAILED_MESSAGE
            const message = template.replace('{id}', id).replace('{status}', String(error.status))
            logger.error(message)
            errorTracker.report(message, error)
        }

        throw error
    }

    // Games often pass ids with stray spaces (copied from configs or typed in engine editors).
    #normalizeId(id: string): string {
        return typeof id === 'string' ? id.trim() : id
    }

    #getIsMain(id: string): boolean {
        const { leaderboards } = bridgeConfig.getValues()
        if (!leaderboards) {
            return false
        }

        const leaderboard = leaderboards.find((p) => p.id === id)
        if (!leaderboard) {
            return false
        }

        return leaderboard.isMain === true
    }
}

export default LeaderboardsModule
