import {
    afterEach, expect, test, vi,
} from 'vitest'
import PlaygamaBridge from '../../src/PlaygamaBridge'
import PlaygamaPlatformBridge from '../../src/platform-bridges/PlaygamaPlatformBridge'

afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
})

test('Playgama shows the configured progress ring regardless of the device date', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-25T12:00:00Z'))
    vi.stubGlobal('PLUGIN_VERSION', 'test')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
        forciblySetPlatformId: 'playgama',
        loadingScreenType: 'ring',
        sendAnalyticsEvents: false,
    })))
    vi.spyOn(PlaygamaPlatformBridge.prototype, 'initialize').mockResolvedValue(undefined)

    const bridge = new PlaygamaBridge()
    await bridge.initialize()
    bridge.setGameLoadingProgress(42)

    expect(document.body.textContent).toContain('42%')
})
