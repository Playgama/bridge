import {
    describe, test, expect, vi, beforeEach, afterEach,
} from 'vitest'
import Recorder from '../../../src/lib/Recorder'

function createRecorder() {
    return new Recorder()
}

function createMockCanvas(options: {
    width?: number
    height?: number
    toDataURL?: string
} = {}) {
    const canvas = document.createElement('canvas')
    canvas.width = options.width ?? 1280
    canvas.height = options.height ?? 720
    vi.spyOn(canvas, 'toDataURL').mockReturnValue(
        options.toDataURL || 'data:image/png;base64,mockData',
    )
    canvas.captureStream = vi.fn().mockReturnValue({
        getTracks: () => [{ stop: vi.fn() }],
    })
    document.body.appendChild(canvas)
    return canvas
}

function mockCapturedScreenshotFrame(
    sourceCanvas: HTMLCanvasElement,
    data = 'data:image/jpeg;base64,capturedFrame',
) {
    const track = {
        kind: 'video',
        readyState: 'live',
        stop: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    }
    const stream = {
        getVideoTracks: () => [track],
        getTracks: () => [track],
    }
    sourceCanvas.captureStream = vi.fn().mockReturnValue(stream)

    const video = document.createElement('video')
    Object.defineProperties(video, {
        videoWidth: { value: sourceCanvas.width },
        videoHeight: { value: sourceCanvas.height },
        requestVideoFrameCallback: {
            value: vi.fn((callback: VideoFrameRequestCallback) => {
                queueMicrotask(() => callback(0, {} as VideoFrameCallbackMetadata))
                return 1
            }),
        },
        cancelVideoFrameCallback: { value: vi.fn() },
    })
    vi.spyOn(video, 'play').mockResolvedValue(undefined)
    vi.spyOn(video, 'pause').mockImplementation(() => {})

    const outputCanvas = document.createElement('canvas')
    const drawImage = vi.fn()
    vi.spyOn(outputCanvas, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
    vi.spyOn(outputCanvas, 'toDataURL').mockReturnValue(data)
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
        if (tagName === 'video') return video
        if (tagName === 'canvas') return outputCanvas
        throw new Error(`Unexpected element: ${tagName}`)
    })

    return { stream, track, video, outputCanvas, drawImage }
}

function createMockRTCPeerConnection() {
    const setParameters = vi.fn().mockResolvedValue(undefined)
    const mockSender = {
        track: { kind: 'video' },
        getParameters: vi.fn().mockReturnValue({ encodings: [{}] }),
        setParameters,
    }
    const mockPc = {
        addTrack: vi.fn(),
        createOffer: vi.fn().mockResolvedValue({ sdp: 'mock-offer-sdp', type: 'offer' }),
        setLocalDescription: vi.fn().mockResolvedValue(undefined),
        setRemoteDescription: vi.fn(),
        remoteDescription: null as RTCSessionDescriptionInit | null,
        addIceCandidate: vi.fn().mockResolvedValue(undefined),
        getSenders: vi.fn().mockReturnValue([mockSender]),
        close: vi.fn(),
        onicecandidate: null as ((e: { candidate: unknown }) => void) | null,
    }
    mockPc.setRemoteDescription.mockImplementation(async (description) => {
        mockPc.remoteDescription = description
    })

    global.RTCPeerConnection = vi.fn().mockImplementation(function () { return mockPc }) as unknown as typeof RTCPeerConnection
    return mockPc
}

describe('Recorder', () => {
    let canvas: HTMLCanvasElement | null = null

    beforeEach(() => {
        vi.restoreAllMocks()
        HTMLCanvasElement.prototype.captureStream = vi.fn()
        global.RTCSessionDescription = vi.fn().mockImplementation(
            function (desc) { return desc },
        ) as unknown as typeof RTCSessionDescription
        global.RTCIceCandidate = vi.fn().mockImplementation(function (c) { return c }) as unknown as typeof RTCIceCandidate
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        if (canvas) {
            canvas.remove()
            canvas = null
        }
        // @ts-expect-error cleanup
        delete global.RTCPeerConnection
        // @ts-expect-error cleanup
        delete global.RTCSessionDescription
        // @ts-expect-error cleanup
        delete global.RTCIceCandidate
    })

    describe('checkAvailability', () => {
        test('should return unavailable when RTCPeerConnection is not defined', () => {
            canvas = createMockCanvas()
            // RTCPeerConnection not defined (deleted in afterEach)

            const module = createRecorder()
            const result = module.checkAvailability()

            expect(result).toEqual({ available: false, reason: 'RTCPeerConnection is not supported' })
        })

        test('should return unavailable when captureStream is not supported', () => {
            canvas = createMockCanvas()
            createMockRTCPeerConnection()
            // @ts-expect-error remove captureStream
            delete HTMLCanvasElement.prototype.captureStream

            const module = createRecorder()
            const result = module.checkAvailability()

            expect(result).toEqual({ available: false, reason: 'captureStream is not supported' })
        })

        test('should return unavailable when canvas is not found', () => {
            createMockRTCPeerConnection()

            const module = createRecorder()
            const result = module.checkAvailability()

            expect(result).toEqual({ available: false, reason: 'Canvas not found' })
        })

        test('should return available when all conditions are met', () => {
            canvas = createMockCanvas()
            createMockRTCPeerConnection()

            const module = createRecorder()
            const result = module.checkAvailability()

            expect(result).toEqual({ available: true, reason: null })
        })
    })

    describe('canvas selection', () => {
        function addCanvas(width: number, height: number, cssWidth = width, cssHeight = height) {
            const element = createMockCanvas({ width, height })
            vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, cssWidth, cssHeight))
            return element
        }

        afterEach(() => {
            document.querySelectorAll('canvas').forEach((element) => element.remove())
        })

        test('records the game instead of a stretched background or a hidden menu canvas', async () => {
            const background = addCanvas(60, 34, 1440, 800)
            background.setAttribute('aria-hidden', 'true')
            const game = addCanvas(413, 784)
            const menu = addCanvas(720, 300, 0, 0)
            createMockRTCPeerConnection()

            const recorder = createRecorder()
            await recorder.startCapture()

            expect(game.captureStream).toHaveBeenCalledWith(30)
            expect(background.captureStream).not.toHaveBeenCalled()
            expect(menu.captureStream).not.toHaveBeenCalled()
        })

        test('considers both drawable and displayed dimensions for screenshots', () => {
            addCanvas(60, 34, 1440, 800)
            addCanvas(2048, 2048, 32, 32)
            const game = addCanvas(400, 760)

            createRecorder().takeScreenshot()

            expect(game.toDataURL).toHaveBeenCalledOnce()
        })

        test('ignores hidden and decorative overlays for surface captures', async () => {
            addCanvas(900, 600).style.visibility = 'hidden'
            addCanvas(900, 600).style.opacity = '0'
            addCanvas(900, 600).setAttribute('aria-hidden', 'true')
            const game = addCanvas(400, 760)
            mockCapturedScreenshotFrame(game)

            await createRecorder().takeScreenshotFromSurface()

            expect(game.captureStream).toHaveBeenCalledOnce()
        })

        test('keeps the first among equally suitable canvases and rechecks on each capture', () => {
            const first = addCanvas(640, 480)
            const second = addCanvas(640, 480)
            const recorder = createRecorder()

            recorder.takeScreenshot()
            expect(first.toDataURL).toHaveBeenCalledOnce()
            first.style.visibility = 'hidden'
            recorder.takeScreenshot()
            expect(second.toDataURL).toHaveBeenCalledOnce()
        })

        test('still captures a single canvas without a visible layout box', () => {
            const only = addCanvas(640, 480, 0, 0)
            only.setAttribute('aria-hidden', 'true')

            createRecorder().takeScreenshot()

            expect(only.toDataURL).toHaveBeenCalledOnce()
        })
    })

    describe('startCapture', () => {
        test('should call onError when not available', async () => {
            createMockRTCPeerConnection()
            const onError = vi.fn()

            const module = createRecorder()
            module.onError = onError
            await module.startCapture()

            expect(onError).toHaveBeenCalledWith('Canvas not found')
        })

        test('should create peer connection and generate offer', async () => {
            canvas = createMockCanvas()
            const mockPc = createMockRTCPeerConnection()
            const onOffer = vi.fn()
            const onStarted = vi.fn()

            const module = createRecorder()
            module.onOffer = onOffer
            module.onStarted = onStarted
            await module.startCapture()

            expect(global.RTCPeerConnection).toHaveBeenCalledWith()
            expect(mockPc.createOffer).toHaveBeenCalled()
            expect(mockPc.setLocalDescription).toHaveBeenCalled()
            expect(onOffer).toHaveBeenCalledWith('mock-offer-sdp')
            expect(onStarted).toHaveBeenCalled()
        })

        test('should configure the peer connection with provided ICE servers', async () => {
            canvas = createMockCanvas()
            createMockRTCPeerConnection()
            const iceServers: RTCIceServer[] = [{
                urls: 'turn:turn.example.com',
                username: 'user',
                credential: 'credential',
            }]

            const module = createRecorder()
            await module.startCapture({ iceServers })

            expect(global.RTCPeerConnection).toHaveBeenCalledWith({ iceServers })
        })

        test('should use custom fps', async () => {
            canvas = createMockCanvas()
            createMockRTCPeerConnection()

            const module = createRecorder()
            await module.startCapture({ fps: 60 })

            expect(canvas.captureStream).toHaveBeenCalledWith(60)
        })

        test('should use default fps of 30', async () => {
            canvas = createMockCanvas()
            createMockRTCPeerConnection()

            const module = createRecorder()
            await module.startCapture()

            expect(canvas.captureStream).toHaveBeenCalledWith(30)
        })

        test('should stop the stream when peer connection creation fails', async () => {
            const stop = vi.fn()
            canvas = createMockCanvas()
            canvas.captureStream = vi.fn().mockReturnValue({
                getTracks: () => [{ stop }],
            })
            global.RTCPeerConnection = vi.fn().mockImplementation(function () {
                throw new Error('Peer connection creation failed')
            }) as unknown as typeof RTCPeerConnection

            const module = createRecorder()

            await expect(module.startCapture()).rejects.toThrow('Peer connection creation failed')
            expect(stop).toHaveBeenCalledOnce()
        })

        test('should release capture resources when offer creation fails', async () => {
            const stop = vi.fn()
            canvas = createMockCanvas()
            canvas.captureStream = vi.fn().mockReturnValue({
                getTracks: () => [{ stop }],
            })
            const mockPc = createMockRTCPeerConnection()
            mockPc.createOffer = vi.fn().mockRejectedValue(new Error('Offer creation failed'))

            const module = createRecorder()

            await expect(module.startCapture()).rejects.toThrow('Offer creation failed')
            expect(stop).toHaveBeenCalledOnce()
            expect(mockPc.close).toHaveBeenCalledOnce()
        })

        test('should apply maxBitrate to video sender', async () => {
            canvas = createMockCanvas()
            const mockPc = createMockRTCPeerConnection()
            const sender = mockPc.getSenders()[0]

            const module = createRecorder()
            await module.startCapture({ maxBitrate: 5000000 })

            expect(sender.getParameters).toHaveBeenCalled()
            expect(sender.setParameters).toHaveBeenCalledWith(
                expect.objectContaining({
                    encodings: [{ maxBitrate: 5000000 }],
                }),
            )
        })

        test('should apply minBitrate to video sender', async () => {
            canvas = createMockCanvas()
            const mockPc = createMockRTCPeerConnection()
            const sender = mockPc.getSenders()[0]

            const module = createRecorder()
            await module.startCapture({ minBitrate: 1000000 })

            expect(sender.setParameters).toHaveBeenCalledWith(
                expect.objectContaining({
                    encodings: [{ minBitrate: 1000000 }],
                }),
            )
        })

        test('should apply both maxBitrate and minBitrate', async () => {
            canvas = createMockCanvas()
            const mockPc = createMockRTCPeerConnection()
            const sender = mockPc.getSenders()[0]

            const module = createRecorder()
            await module.startCapture({ maxBitrate: 5000000, minBitrate: 1000000 })

            expect(sender.setParameters).toHaveBeenCalledWith(
                expect.objectContaining({
                    encodings: [{ maxBitrate: 5000000, minBitrate: 1000000 }],
                }),
            )
        })

        test('should call setParameters without bitrate fields when not specified', async () => {
            canvas = createMockCanvas()
            const mockPc = createMockRTCPeerConnection()
            const sender = mockPc.getSenders()[0]

            const module = createRecorder()
            await module.startCapture()

            expect(sender.setParameters).toHaveBeenCalledWith(
                expect.objectContaining({ encodings: [{}] }),
            )
        })

        test('should forward ice candidates', async () => {
            canvas = createMockCanvas()
            const mockPc = createMockRTCPeerConnection()
            const onIceCandidate = vi.fn()
            const mockCandidate = { candidate: 'mock-candidate', sdpMid: '0', sdpMLineIndex: 0 }

            const module = createRecorder()
            module.onIceCandidate = onIceCandidate
            await module.startCapture()

            mockPc.onicecandidate?.({
                candidate: { toJSON: () => mockCandidate },
            })

            expect(onIceCandidate).toHaveBeenCalledWith(mockCandidate)
        })

        test('should not forward null ice candidates', async () => {
            canvas = createMockCanvas()
            const mockPc = createMockRTCPeerConnection()
            const onIceCandidate = vi.fn()

            const module = createRecorder()
            module.onIceCandidate = onIceCandidate
            await module.startCapture()

            mockPc.onicecandidate?.({ candidate: null })

            expect(onIceCandidate).not.toHaveBeenCalled()
        })

        test('should not throw when callbacks are not set', async () => {
            canvas = createMockCanvas()
            createMockRTCPeerConnection()

            const module = createRecorder()
            await expect(module.startCapture()).resolves.toBeUndefined()
        })

        test('should not emit an old offer after a newer capture starts', async () => {
            canvas = createMockCanvas()
            const firstPc = createMockRTCPeerConnection()
            const secondPc = createMockRTCPeerConnection()
            let resolveFirstOffer!: (offer: RTCSessionDescriptionInit) => void
            firstPc.createOffer = vi.fn(() => new Promise((resolve) => {
                resolveFirstOffer = resolve
            }))
            secondPc.createOffer = vi.fn().mockResolvedValue({
                sdp: 'fresh-offer-sdp',
                type: 'offer',
            })
            global.RTCPeerConnection = vi.fn()
                .mockImplementationOnce(function () { return firstPc })
                .mockImplementationOnce(function () { return secondPc }) as unknown as typeof RTCPeerConnection
            const onOffer = vi.fn()
            const onIceCandidate = vi.fn()
            const onStarted = vi.fn()
            const module = createRecorder()
            module.onOffer = onOffer
            module.onIceCandidate = onIceCandidate
            module.onStarted = onStarted

            const firstStart = module.startCapture()
            await vi.waitFor(() => expect(firstPc.createOffer).toHaveBeenCalled())
            module.stopCapture()
            await module.startCapture()
            resolveFirstOffer({ sdp: 'stale-offer-sdp', type: 'offer' })
            await firstStart
            firstPc.onicecandidate?.({
                candidate: { toJSON: () => ({ candidate: 'stale-candidate' }) },
            })
            secondPc.onicecandidate?.({
                candidate: { toJSON: () => ({ candidate: 'fresh-candidate' }) },
            })

            expect(onOffer).toHaveBeenCalledOnce()
            expect(onOffer).toHaveBeenCalledWith('fresh-offer-sdp')
            expect(onIceCandidate).toHaveBeenCalledOnce()
            expect(onIceCandidate).toHaveBeenCalledWith({ candidate: 'fresh-candidate' })
            expect(onStarted).toHaveBeenCalledOnce()
            expect(firstPc.setLocalDescription).not.toHaveBeenCalled()
        })
    })

    describe('takeScreenshot', () => {
        test('should return an error when canvas is not found', () => {
            const module = createRecorder()

            expect(module.takeScreenshot()).toEqual({
                success: false,
                reason: 'Canvas not found',
                data: null,
            })
        })

        test('should capture the painted surface without reading the source drawing buffer', async () => {
            canvas = createMockCanvas()
            const sourceToDataURL = canvas.toDataURL
            const { track, video, outputCanvas, drawImage } = mockCapturedScreenshotFrame(canvas)

            const module = createRecorder()
            const result = await module.takeScreenshotFromSurface({
                type: 'image/jpeg',
                quality: 0.85,
            })

            expect(sourceToDataURL).not.toHaveBeenCalled()
            expect(canvas.captureStream).toHaveBeenCalledWith(30)
            expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 1280, 720)
            expect(outputCanvas.toDataURL).toHaveBeenCalledWith('image/jpeg', 0.85)
            expect(track.stop).toHaveBeenCalledOnce()
            expect(result).toEqual({
                success: true,
                reason: null,
                data: 'data:image/jpeg;base64,capturedFrame',
            })
        })

        test('should stop only the screenshot track while recording capture is active', async () => {
            canvas = createMockCanvas()
            const recordingTrack = { kind: 'video', stop: vi.fn() }
            const recordingStream = {
                getVideoTracks: () => [recordingTrack],
                getTracks: () => [recordingTrack],
            }
            const { stream, track } = mockCapturedScreenshotFrame(canvas)
            vi.mocked(canvas.captureStream)
                .mockReset()
                .mockReturnValueOnce(recordingStream as unknown as MediaStream)
                .mockReturnValueOnce(stream as unknown as MediaStream)
            const peerConnection = createMockRTCPeerConnection()
            const module = createRecorder()

            await module.startCapture()
            await module.takeScreenshotFromSurface()

            expect(recordingTrack.stop).not.toHaveBeenCalled()
            expect(track.stop).toHaveBeenCalledOnce()
            expect(peerConnection.close).not.toHaveBeenCalled()
        })

        test('should return an error when canvas serialization fails', () => {
            canvas = createMockCanvas()
            vi.spyOn(canvas, 'toDataURL').mockImplementation(() => {
                throw new DOMException('Canvas is tainted', 'SecurityError')
            })

            const module = createRecorder()

            expect(module.takeScreenshot()).toEqual({
                success: false,
                reason: 'Canvas is tainted',
                data: null,
            })
        })

        test('should downscale oversized screenshots', () => {
            canvas = createMockCanvas({ width: 3840, height: 2160 })
            const resizedCanvas = document.createElement('canvas')
            const drawImage = vi.fn()
            vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
                if (tagName === 'canvas') return resizedCanvas
                throw new Error(`Unexpected element: ${tagName}`)
            })
            vi.spyOn(resizedCanvas, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
            vi.spyOn(resizedCanvas, 'toDataURL').mockReturnValue('data:image/png;base64,resized')

            const module = createRecorder()
            const result = module.takeScreenshot({ maxWidth: 1920, maxHeight: 1080 })

            expect(resizedCanvas.width).toBe(1920)
            expect(resizedCanvas.height).toBe(1080)
            expect(drawImage).toHaveBeenCalledWith(canvas, 0, 0, 1920, 1080)
            expect(result.data).toBe('data:image/png;base64,resized')
        })
    })

    describe('handleAnswer', () => {
        test('should set remote description after startCapture', async () => {
            canvas = createMockCanvas()
            const mockPc = createMockRTCPeerConnection()

            const module = createRecorder()
            await module.startCapture()
            await module.handleAnswer({ sdp: 'mock-answer-sdp' })

            expect(mockPc.setRemoteDescription).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'answer', sdp: 'mock-answer-sdp' }),
            )
        })

        test('should do nothing when peer connection does not exist', async () => {
            const module = createRecorder()
            await expect(module.handleAnswer({ sdp: 'mock-answer-sdp' })).resolves.toBeUndefined()
        })
    })

    describe('handleIce', () => {
        test('should add ice candidate after remote answer is set', async () => {
            canvas = createMockCanvas()
            const mockPc = createMockRTCPeerConnection()

            const candidate = { candidate: 'mock', sdpMid: '0', sdpMLineIndex: 0 }
            const module = createRecorder()
            await module.startCapture()
            await module.handleAnswer({ sdp: 'mock-answer-sdp' })
            await module.handleIce(candidate)

            expect(mockPc.addIceCandidate).toHaveBeenCalled()
        })

        test('should queue ice candidate while remote answer is being set', async () => {
            canvas = createMockCanvas()
            const mockPc = createMockRTCPeerConnection()
            let resolveRemoteDescription!: () => void
            mockPc.setRemoteDescription.mockImplementation((description) => new Promise<void>((resolve) => {
                resolveRemoteDescription = () => {
                    mockPc.remoteDescription = description
                    resolve()
                }
            }))

            const candidate = { candidate: 'early', sdpMid: '0', sdpMLineIndex: 0 }
            const module = createRecorder()
            await module.startCapture()
            const answerPromise = module.handleAnswer({ sdp: 'mock-answer-sdp' })
            await vi.waitFor(() => expect(mockPc.setRemoteDescription).toHaveBeenCalled())

            await module.handleIce(candidate)
            expect(mockPc.addIceCandidate).not.toHaveBeenCalled()

            resolveRemoteDescription()
            await answerPromise
            expect(mockPc.addIceCandidate).toHaveBeenCalledWith(candidate)
        })

        test('should discard queued ice candidates when capture stops', async () => {
            canvas = createMockCanvas()
            const firstPc = createMockRTCPeerConnection()
            const secondPc = createMockRTCPeerConnection()
            global.RTCPeerConnection = vi.fn()
                .mockImplementationOnce(function () { return firstPc })
                .mockImplementationOnce(function () { return secondPc }) as unknown as typeof RTCPeerConnection

            const module = createRecorder()
            await module.startCapture()
            await module.handleIce({ candidate: 'stale', sdpMid: '0', sdpMLineIndex: 0 })
            module.stopCapture()
            await module.startCapture()
            await module.handleAnswer({ sdp: 'fresh-answer-sdp' })

            expect(firstPc.addIceCandidate).not.toHaveBeenCalled()
            expect(secondPc.addIceCandidate).not.toHaveBeenCalled()
        })

        test('should do nothing when peer connection does not exist', async () => {
            const module = createRecorder()
            await expect(module.handleIce({ candidate: 'mock' })).resolves.toBeUndefined()
        })

        test('should do nothing when candidate is null', async () => {
            canvas = createMockCanvas()
            const mockPc = createMockRTCPeerConnection()

            const module = createRecorder()
            await module.startCapture()
            await module.handleIce(null)

            expect(mockPc.addIceCandidate).not.toHaveBeenCalled()
        })
    })

    describe('stopCapture', () => {
        test('should stop tracks and close peer connection', async () => {
            const stopFn = vi.fn()
            canvas = createMockCanvas()
            canvas.captureStream = vi.fn().mockReturnValue({
                getTracks: () => [{ stop: stopFn }],
            })
            const mockPc = createMockRTCPeerConnection()

            const module = createRecorder()
            await module.startCapture()
            module.stopCapture()

            expect(stopFn).toHaveBeenCalled()
            expect(mockPc.close).toHaveBeenCalled()
        })

        test('should not throw when called without startCapture', () => {
            const module = createRecorder()
            expect(() => module.stopCapture()).not.toThrow()
        })

        test('should allow startCapture again after stopCapture', async () => {
            canvas = createMockCanvas()
            createMockRTCPeerConnection()
            const onStarted = vi.fn()

            const module = createRecorder()
            module.onStarted = onStarted
            await module.startCapture()
            module.stopCapture()
            await module.startCapture()

            expect(onStarted).toHaveBeenCalledTimes(2)
        })
    })
})
