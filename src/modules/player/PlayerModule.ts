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
import { resolvePlatformOptions, type AnyRecord } from '../../utils'
import { getGuestUser } from './guestUser'
import storageModule from '../storage'

export type PlayerAuthorizeOptions = AnyRecord & Partial<Record<PlatformId, AnyRecord>>

export interface PlayerBridgeContract extends PlatformBridgeLike {
    platformId: PlatformId
    isPlayerAuthorizationSupported: boolean
    isPlayerAuthorized: boolean
    playerId: string | null
    playerName: string | null
    playerPhotos: string[]
    playerExtra: AnyRecord
    isPlayerEditProfileSupported: boolean
    authorizePlayer(options?: PlayerAuthorizeOptions): Promise<unknown>
    editPlayerProfile(): Promise<unknown>
}

class PlayerModule extends ModuleBase<PlayerBridgeContract> {
    get isAuthorizationSupported(): boolean {
        return this._platformBridge.isPlayerAuthorizationSupported
    }

    get isAuthorized(): boolean {
        return this._platformBridge.isPlayerAuthorized
    }

    get isGuest(): boolean {
        if (!this._platformBridge.isPlayerAuthorized) {
            return true
        }
        const id = this._platformBridge.playerId
        return !id || id === getGuestUser().id
    }

    get id(): string | null {
        return this._platformBridge.playerId
    }

    get name(): string | null {
        return this._platformBridge.playerName
    }

    get photos(): string[] {
        return this._platformBridge.playerPhotos
    }

    get extra(): AnyRecord {
        return this._platformBridge.playerExtra
    }

    get isEditProfileSupported(): boolean {
        return this._platformBridge.isPlayerEditProfileSupported
    }

    authorize(options?: PlayerAuthorizeOptions): Promise<unknown> {
        const resolvedOptions = resolvePlatformOptions(options, this._platformBridge.platformId)

        if (!this.isAuthorizationSupported) {
            return Promise.reject()
        }

        // Unsent storage changes belong to the current player: send them before the player changes.
        // Not awaited, so the platform auth prompt still opens within the user gesture.
        storageModule.flush()
        return this._platformBridge.authorizePlayer(resolvedOptions)
    }

    // Opens the platform profile editor; on success name and photos hold the saved values.
    editProfile(): Promise<unknown> {
        if (!this.isEditProfileSupported) {
            return Promise.reject()
        }

        return this._platformBridge.editPlayerProfile()
    }
}

export default PlayerModule
