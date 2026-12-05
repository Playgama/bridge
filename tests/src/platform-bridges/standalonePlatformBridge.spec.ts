import {
    describe, test, expect, vi, afterEach,
} from 'vitest'
import StandalonePlatformBridge from '../../../src/platform-bridges/StandalonePlatformBridge'

vi.mock('../../../src/utils', async (importOriginal) => ({
    ...await importOriginal<typeof import('../../../src/utils')>(),
    addJavaScript: () => Promise.resolve(),
    waitFor: () => Promise.resolve(),
}))

async function createInitializedBridge(analytics?: { send?: (eventName: string) => void }) {
    const bridge = new StandalonePlatformBridge()
    Object.assign(window, {
        [bridge.sdkGlobalName]: {
            platformService: { getLanguage: () => 'en' },
            advService: { subscribeToAdStateChanges: vi.fn() },
            analytics,
        },
    })
    await bridge.initialize()
    return bridge
}

describe('StandalonePlatformBridge analytics', () => {
    afterEach(() => {
        Reflect.deleteProperty(window, 'PLAYGAMA_WRAP')
    })

    test('passes the event name to the platform SDK without its data', async () => {
        const send = vi.fn()
        const bridge = await createInitializedBridge({ send })

        ;(bridge.sendAnalyticsEvent as (name: string, data: unknown) => void)('level_completed', { level: 1 })

        expect(send.mock.calls).toEqual([['level_completed']])
    })

    test('does nothing before initialization or without SDK support', async () => {
        expect(() => new StandalonePlatformBridge().sendAnalyticsEvent('level_completed')).not.toThrow()

        const bridge = await createInitializedBridge()
        expect(() => bridge.sendAnalyticsEvent('level_completed')).not.toThrow()
    })
})
