const CANDIDATES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']

function pickMime(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  return CANDIDATES.find((mime) => MediaRecorder.isTypeSupported(mime)) ?? ''
}

export function canRecord(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && Boolean(pickMime())
}

/** Microphone recording whose container the browser actually supports (mp4 on iOS). */
export class Recorder {
  #recorder: MediaRecorder | null = null
  #stream: MediaStream | null = null
  #context: AudioContext | null = null
  #timer = 0
  #chunks: BlobPart[] = []
  #mime = ''

  get mime(): string {
    return this.#mime
  }

  async start(onLevel?: (level: number) => void): Promise<void> {
    const mime = pickMime()
    if (!mime) throw new Error('这个浏览器不能录音')
    this.#mime = mime
    this.#chunks = []
    this.#stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    })
    this.#recorder = new MediaRecorder(this.#stream, { mimeType: mime })
    this.#recorder.ondataavailable = (event) => {
      if (event.data.size > 0) this.#chunks.push(event.data)
    }
    this.#recorder.start(250)

    if (!onLevel) return
    this.#context = new AudioContext()
    const analyser = this.#context.createAnalyser()
    analyser.fftSize = 1024
    this.#context.createMediaStreamSource(this.#stream).connect(analyser)
    const data = new Uint8Array(analyser.fftSize)
    const tick = () => {
      analyser.getByteTimeDomainData(data)
      let sum = 0
      for (const value of data) {
        const sample = (value - 128) / 128
        sum += sample * sample
      }
      onLevel(Math.min(1, Math.sqrt(sum / data.length) * 6))
      this.#timer = requestAnimationFrame(tick)
    }
    tick()
  }

  stop(): Promise<Blob> {
    const recorder = this.#recorder
    if (!recorder) return Promise.resolve(new Blob([], { type: this.#mime }))
    return new Promise((resolve) => {
      recorder.onstop = () => resolve(new Blob(this.#chunks, { type: this.#mime }))
      if (recorder.state !== 'inactive') recorder.stop()
      else resolve(new Blob(this.#chunks, { type: this.#mime }))
      this.#release()
    })
  }

  cancel(): void {
    if (this.#recorder && this.#recorder.state !== 'inactive') this.#recorder.stop()
    this.#chunks = []
    this.#release()
  }

  #release(): void {
    cancelAnimationFrame(this.#timer)
    this.#stream?.getTracks().forEach((track) => track.stop())
    this.#stream = null
    void this.#context?.close().catch(() => {})
    this.#context = null
    this.#recorder = null
  }
}
