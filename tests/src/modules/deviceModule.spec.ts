import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import bridgeConfig from '../../../src/lib/bridge-config'
import DeviceModule, { type DeviceBridgeContract } from '../../../src/modules/device/DeviceModule'
import { DEVICE_OS, DEVICE_TYPE, type DeviceOs } from '../../../src/modules/device/constants'

function initialize(deviceOs: DeviceOs, preventIosCanvasGestures?: boolean) {
    vi.spyOn(bridgeConfig, 'getValues').mockReturnValue({ device: { preventIosCanvasGestures } })
    new DeviceModule().initialize({ deviceOs, deviceType: DEVICE_TYPE.MOBILE } as DeviceBridgeContract)
}

function dispatch(target: Element, type: string, cancelable = true) {
    const event = new Event(type, { bubbles: true, cancelable })
    target.dispatchEvent(event)
    return event.defaultPrevented
}

describe('iOS canvas gestures', () => {
    beforeEach(() => {
        vi.stubGlobal('document', document.implementation.createHTMLDocument())
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    })

    test.each([
        [DEVICE_OS.IOS, undefined],
        [DEVICE_OS.IOS, false],
        [DEVICE_OS.ANDROID, true],
        [DEVICE_OS.MACOS, true],
    ] as const)('keeps browser taps on %s with option %s', (os, enabled) => {
        initialize(os, enabled)
        const canvas = document.body.appendChild(document.createElement('canvas'))
        expect(dispatch(canvas, 'touchstart')).toBe(false)
        expect(dispatch(canvas, 'touchend')).toBe(false)
    })

    test.each(['touchstart', 'touchend'])('protects %s even when the game stops propagation', (type) => {
        initialize(DEVICE_OS.IOS, true)
        const canvas = document.body.appendChild(document.createElement('canvas'))
        const onTouch = vi.fn((event: Event) => event.stopPropagation())
        canvas.addEventListener(type, onTouch)

        expect(dispatch(canvas, type)).toBe(true)
        expect(onTouch).toHaveBeenCalledOnce()
    })

    test('protects late and replacement canvases without swallowing controls', () => {
        initialize(DEVICE_OS.IOS, true)
        const button = document.body.appendChild(document.createElement('button'))
        const onTouch = vi.fn()
        for (let i = 0; i < 2; i++) {
            const canvas = document.body.appendChild(document.createElement('canvas'))
            canvas.addEventListener('touchstart', onTouch)
            for (const type of ['touchstart', 'touchend']) {
                expect(dispatch(canvas, type)).toBe(true)
                expect(dispatch(canvas, type, false)).toBe(false)
                expect(dispatch(button, type)).toBe(false)
            }
            for (const type of ['pointerdown', 'pointermove', 'pointerup', 'touchmove', 'touchcancel']) {
                expect(dispatch(canvas, type)).toBe(false)
            }
            canvas.remove()
        }
        expect(onTouch).toHaveBeenCalledTimes(4)
    })
})
