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

const BROWSER_DEFAULTS_PROTECTION_ID = 'bridge-browser-defaults-protection'

export function applyBrowserDefaultsProtection(): void {
    if (document.getElementById(BROWSER_DEFAULTS_PROTECTION_ID)) {
        return
    }

    // These are defaults for games that set nothing themselves. The style goes first in <head>,
    // so any rule of the game's own on the same element comes later and wins.
    // No touch-action here: a game that sets `touch-action: none` on html or body must keep it
    // (otherwise Chrome on Android takes a drag over the game for a page scroll and sends
    // pointercancel), and `manipulation` stops dblclick on iOS.
    const style = document.createElement('style')
    style.id = BROWSER_DEFAULTS_PROTECTION_ID
    style.textContent = `
        html, body, canvas {
            -webkit-user-select: none;
            user-select: none;
            -webkit-touch-callout: none;
            -webkit-tap-highlight-color: transparent;
        }
        html, body {
            overscroll-behavior: contain;
        }
        input, textarea, [contenteditable] {
            -webkit-user-select: text;
            user-select: text;
            -webkit-touch-callout: default;
        }
    `
    document.head.prepend(style)
    document.addEventListener('contextmenu', (e) => e.preventDefault())
    document.addEventListener('selectstart', (e) => e.preventDefault())
    // iOS Safari only: pinch zoom of the page
    document.addEventListener('gesturestart', (e) => e.preventDefault())
}
