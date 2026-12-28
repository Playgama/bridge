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

import {
    LOADING_SCREEN_TYPE,
    LOADING_LOGO_TYPE,
    LOADING_SCREEN_LOGO_PRESETS,
    LOADING_SCREEN_HIDE_GATE_TIMEOUT,
    LOADING_SCREEN_GAME_READY_TIMEOUT,
    type LoadingScreenType,
    type LoadingLogoType,
} from './constants'
import type { LoadingScreenView } from './types'
import LogoLoadingView from './LogoLoadingView'
import RingLoadingView, { type RingColors } from './RingLoadingView'
import PlaygamaLoadingView from './PlaygamaLoadingView'
import XmasLoadingView from './XmasLoadingView'
import waitForSmoothFrames from './waitForSmoothFrames'
import Deferred from '../Deferred'

export interface LoadingScreenOptions {
    type?: LoadingScreenType
    logo?: LoadingLogoType
    showLoadingText?: boolean
    ringColors?: RingColors
}

class LoadingScreen {
    #view: LoadingScreenView | null = null

    #currentProgress: number | null = null

    #completed = false

    #hideGate: Promise<unknown> | null = null

    #gameReady = new Deferred<void>()

    // Settles once the view is gone after reaching 100%.
    #hidden: Promise<void> = Promise.resolve()

    // Delays hiding the screen until the given promise settles. Used to keep the
    // logo at 100% while the branded loading sound is still playing.
    setHideGate(gate: Promise<unknown>): void {
        this.#hideGate = gate
    }

    show({
        type = LOADING_SCREEN_TYPE.PLAYGAMA,
        logo = LOADING_LOGO_TYPE.FULL,
        showLoadingText = false,
        ringColors,
    }: LoadingScreenOptions = {}): void {
        this.#view = this.#createView(type, logo, showLoadingText, ringColors)
        this.#view.show()
    }

    setProgress(percent: number, isFallback = false): void {
        if (this.#completed || !this.#view) {
            return
        }

        if (isFallback && this.#currentProgress !== null) {
            return
        }

        this.#currentProgress = percent

        const progress = Math.max(0, Math.min(100, percent))
        const view = this.#view

        if (progress < 100) {
            view.setProgress(progress)
            return
        }

        // 100%: the last sweep, then a hold until the game is ready, then the finale.
        // Both animations wait for smooth frames, so the game's heavy first frames don't swallow them.
        this.#completed = true
        const canHide = Promise.all([this.#waitForGameReady(), this.#waitForHideGate()])
        this.#hidden = waitForSmoothFrames()
            .then(() => view.setProgress(100))
            .then(() => canHide)
            .then(() => waitForSmoothFrames())
            .then(() => view.hide())
    }

    // The game is ready: sends the screen to 100% if it is not there yet, and resolves
    // once the screen is gone, at once when nothing is shown.
    complete(): Promise<void> {
        this.#gameReady.resolve()
        this.setProgress(100)
        return this.#hidden
    }

    #waitForGameReady(): Promise<unknown> {
        const timeout = new Promise((resolve) => {
            setTimeout(resolve, LOADING_SCREEN_GAME_READY_TIMEOUT)
        })
        return Promise.race([this.#gameReady.promise, timeout])
    }

    #waitForHideGate(): Promise<unknown> {
        if (!this.#hideGate) {
            return Promise.resolve()
        }

        const timeout = new Promise((resolve) => {
            setTimeout(resolve, LOADING_SCREEN_HIDE_GATE_TIMEOUT)
        })
        return Promise.race([this.#hideGate.catch(() => {}), timeout])
    }

    #createView(
        type: LoadingScreenType,
        logo: LoadingLogoType,
        showLoadingText: boolean,
        ringColors?: RingColors,
    ): LoadingScreenView {
        switch (type) {
            case LOADING_SCREEN_TYPE.RING:
                return new RingLoadingView(ringColors)
            case LOADING_SCREEN_TYPE.LOGO: {
                const preset = LOADING_SCREEN_LOGO_PRESETS[logo] ?? LOADING_SCREEN_LOGO_PRESETS[LOADING_LOGO_TYPE.FULL]
                return new LogoLoadingView(preset, showLoadingText)
            }
            case LOADING_SCREEN_TYPE.XMAS:
                return new XmasLoadingView()
            default:
                return new PlaygamaLoadingView()
        }
    }
}

export default LoadingScreen
