import {
    describe, test, expect, beforeAll, afterEach,
} from 'vitest'
import { applyBrowserDefaultsProtection } from '../../../src/utils/dom'

const STYLE_ID = 'bridge-browser-defaults-protection'

// Dispatches a cancelable event the way the browser does and tells whether it was cancelled.
function isCancelled(target: EventTarget, type: string): boolean {
    return !target.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))
}

function append<T extends Node>(node: T): T {
    document.body.appendChild(node)
    return node
}

describe('applyBrowserDefaultsProtection', () => {
    beforeAll(() => {
        applyBrowserDefaultsProtection()
    })

    afterEach(() => {
        document.body.innerHTML = ''
    })

    test('adds the protection styles once', () => {
        applyBrowserDefaultsProtection()

        const styles = document.querySelectorAll(`#${STYLE_ID}`)
        expect(styles).toHaveLength(1)

        const css = styles[0].textContent ?? ''
        expect(css).toContain('html, body, canvas {')
        expect(css).toContain('-webkit-touch-callout: none;')
        expect(css).toContain('-webkit-tap-highlight-color: transparent;')
        // A touch-action here would override the game's own touch-action on html or body.
        expect(css).not.toContain('touch-action')
    })

    test('cancels the context menu', () => {
        const div = append(document.createElement('div'))
        expect(isCancelled(div, 'contextmenu')).toBe(true)
    })

    test('cancels the iOS pinch gesture', () => {
        const canvas = append(document.createElement('canvas'))
        expect(isCancelled(canvas, 'gesturestart')).toBe(true)
    })

    test('cancels text selection', () => {
        const canvas = append(document.createElement('canvas'))
        const div = append(document.createElement('div'))
        const text = div.appendChild(document.createTextNode('Level 1'))

        expect(isCancelled(canvas, 'selectstart')).toBe(true)
        expect(isCancelled(div, 'selectstart')).toBe(true)
        expect(isCancelled(text, 'selectstart')).toBe(true)
        expect(isCancelled(document.body, 'selectstart')).toBe(true)
    })
})
