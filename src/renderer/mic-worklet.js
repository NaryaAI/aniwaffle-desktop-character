// 20 ms frames of 48 kHz mono Int16 for the main process.
class MicFrames extends AudioWorkletProcessor {
  frame = new Int16Array(960)
  n = 0

  process([input]) {
    const channel = input?.[0]
    if (!channel) return true
    for (let i = 0; i < channel.length; i++) {
      const v = Math.max(-1, Math.min(1, channel[i]))
      this.frame[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff
      if (this.n === this.frame.length) {
        this.port.postMessage(this.frame, [this.frame.buffer])
        this.frame = new Int16Array(960)
        this.n = 0
      }
    }
    return true
  }
}

registerProcessor('mic-frames', MicFrames)
