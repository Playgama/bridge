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

    // No touch-action here. This style is added after the game's own CSS and would replace
    // a game's `touch-action: none` on html or body; Chrome on Android then takes a drag
    // over the game for a page scroll and cancels the game's pointer (pointercancel).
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
    document.head.appendChild(style)
    document.addEventListener('contextmenu', (e) => e.preventDefault())
    document.addEventListener('selectstart', (e) => e.preventDefault())
    // iOS Safari only: pinch zoom of the page
    document.addEventListener('gesturestart', (e) => e.preventDefault())
}
