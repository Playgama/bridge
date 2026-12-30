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

import PlaygamaBridge from './PlaygamaBridge'
import { errorTracker } from './modules/analytics'

/* eslint-disable camelcase -- Webpack runtime global for the current bundle. */
declare let __webpack_public_path__: string

// A Runner page must resolve lazy chunks beside its own verified SDK, even
// when a distribution build configured an absolute public path for players.
if (window.playgamaLaunch && typeof __webpack_public_path__ !== 'undefined') {
    const script = document.currentScript as HTMLScriptElement | null
    if (!script?.src || new URL(script.src).origin !== window.location.origin) throw new Error('Local SDK required')
    __webpack_public_path__ = new URL('.', script.src).href
}

/* eslint-enable camelcase */
if (!window.bridge && !window.playgamaBridge) {
    if (!window.playgamaLaunch) errorTracker.install()
    window.bridge = new PlaygamaBridge()
    window.playgamaBridge = window.bridge
}
