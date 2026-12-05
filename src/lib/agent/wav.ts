// The recording of a voice question in the web assistant (docs/ai-assistant.md, «Вопрос голосом»): 16 kHz mono 16-bit
// PCM in a WAV file with the canonical 44-byte header. The browser writes it (voice-input.tsx); the server reads its
// length from its size, which the header must state exactly. Uncompressed audio cannot claim to be shorter than it is,
// so the server knows what a recognition will cost before it sends the audio anywhere. Shared by browser and server.

export const VOICE_SAMPLE_RATE = 16_000;
export const VOICE_MAX_SECONDS = 60;
export const VOICE_MIN_SECONDS = 0.5;
export const WAV_HEADER_BYTES = 44;
const BYTES_PER_SECOND = VOICE_SAMPLE_RATE * 2;
export const VOICE_MAX_BYTES = WAV_HEADER_BYTES + VOICE_MAX_SECONDS * BYTES_PER_SECOND;

/** Mono samples at any rate to 16 kHz: each output sample is the mean of its span of input, enough for speech. */
export function resampleTo16k(input: Float32Array, rate: number): Float32Array {
  if (!Number.isFinite(rate) || rate <= 0) throw new Error("Invalid sample rate");
  if (rate === VOICE_SAMPLE_RATE) return input.slice();
  const ratio = rate / VOICE_SAMPLE_RATE;
  const length = Math.floor(input.length / ratio);
  const output = new Float32Array(length);
  for (let index = 0; index < length; index++) {
    const start = Math.floor(index * ratio);
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((index + 1) * ratio)));
    let sum = 0;
    for (let at = start; at < end; at++) sum += input[at];
    output[index] = sum / (end - start);
  }
  return output;
}

/** 16 kHz mono samples (-1…1) as a WAV file; anything past 60 seconds is cut off. */
export function encodeWav(samples: Float32Array): Uint8Array {
  const count = Math.min(samples.length, VOICE_MAX_SECONDS * VOICE_SAMPLE_RATE);
  const view = new DataView(new ArrayBuffer(WAV_HEADER_BYTES + count * 2));
  const tag = (offset: number, value: string) => { for (let index = 0; index < 4; index++) view.setUint8(offset + index, value.charCodeAt(index)); };
  tag(0, "RIFF"); view.setUint32(4, 36 + count * 2, true); tag(8, "WAVE");
  tag(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, VOICE_SAMPLE_RATE, true); view.setUint32(28, BYTES_PER_SECOND, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, "data"); view.setUint32(40, count * 2, true);
  for (let index = 0; index < count; index++) {
    const sample = Math.max(-1, Math.min(1, Number.isFinite(samples[index]) ? samples[index] : 0));
    view.setInt16(WAV_HEADER_BYTES + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return new Uint8Array(view.buffer);
}

/** The length in seconds of a recording in exactly the format encodeWav writes; null for anything else. */
export function wavSeconds(bytes: Uint8Array): number | null {
  if (bytes.length < WAV_HEADER_BYTES + 2) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) => String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
  const data = bytes.length - WAV_HEADER_BYTES;
  if (tag(0) !== "RIFF" || view.getUint32(4, true) !== bytes.length - 8 || tag(8) !== "WAVE"
    || tag(12) !== "fmt " || view.getUint32(16, true) !== 16 || view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== 1
    || view.getUint32(24, true) !== VOICE_SAMPLE_RATE || view.getUint32(28, true) !== BYTES_PER_SECOND
    || view.getUint16(32, true) !== 2 || view.getUint16(34, true) !== 16
    || tag(36) !== "data" || view.getUint32(40, true) !== data || data % 2 !== 0) return null;
  return data / BYTES_PER_SECOND;
}
