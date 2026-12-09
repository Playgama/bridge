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
    LOADING_SCREEN_SMOOTH_FRAMES,
    LOADING_SCREEN_SMOOTH_FRAME_INTERVAL,
    LOADING_SCREEN_SMOOTH_FRAMES_TIMEOUT,
} from './constants'

// Resolves once a few frames in a row run on time, so an animation started then is seen
// from its start, not swallowed by a long frame of the game. Gives up after a timeout.
export default function waitForSmoothFrames(): Promise<void> {
    return new Promise((resolve) => {
        let smooth = 0
        let last = -1
        let done = false

        const finish = (): void => {
            done = true
            resolve()
        }

        const tick = (now: number): void => {
            if (done) {
                return
            }

            smooth = last >= 0 && now - last <= LOADING_SCREEN_SMOOTH_FRAME_INTERVAL ? smooth + 1 : 0
            last = now

            if (smooth >= LOADING_SCREEN_SMOOTH_FRAMES) {
                finish()
                return
            }

            requestAnimationFrame(tick)
        }

        requestAnimationFrame(tick)
        setTimeout(() => {
            if (!done) {
                finish()
            }
        }, LOADING_SCREEN_SMOOTH_FRAMES_TIMEOUT)
    })
}
