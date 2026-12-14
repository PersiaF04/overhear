// Original royalty-free music bed for the trailer: a small synth score written as WAV.
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const sr = 44_100, seconds = 82, n = sr * seconds;
const out = new Float32Array(n);
const midi = (m) => 440 * 2 ** ((m - 69) / 12);
const chords = [[45, 52, 57, 60], [41, 48, 53, 57], [48, 55, 60, 64], [43, 50, 55, 59]];
const env = (t, a, d) => Math.min(1, t / a) * Math.exp(-t / d);

for (let i = 0; i < n; i++) {
  const t = i / sr, bar = Math.floor(t / 4), inBar = t % 4;
  const chord = chords[bar % chords.length];
  let v = 0;
  for (const [j, note] of chord.entries()) {
    const f = midi(note), wobble = 1 + 0.002 * Math.sin(2 * Math.PI * (0.08 + j * 0.025) * t);
    v += 0.055 * Math.sin(2 * Math.PI * f * wobble * t + j) * env(inBar, 1.2, 5.5);
    v += 0.018 * Math.sin(2 * Math.PI * f * 2.01 * t) * env(inBar, 1.6, 7);
  }
  const beat = 60 / 112, phase = t % beat;
  v += 0.22 * Math.sin(2 * Math.PI * (44 + 55 * Math.exp(-phase * 28)) * phase) * Math.exp(-phase * 30);
  const hash = Math.sin(i * 12.9898) * 43758.5453 % 1;
  const noise = hash < 0 ? hash + 1 : hash;
  if (Math.floor(t / beat) % 2 === 1) v += 0.035 * (noise * 2 - 1) * Math.exp(-phase * 90);
  v += 0.035 * Math.sin(2 * Math.PI * midi(chord[0] - 12) * t) * Math.exp(-phase * 7);
  if (t > 76) v += 0.018 * Math.sin(2 * Math.PI * (700 + (t - 76) * 120) * t) * (t - 76) / 6;
  const edge = Math.min(1, t / 1.5, (seconds - t) / 3);
  out[i] = v * edge * 0.9;
}

const bytes = new Uint8Array(44 + n * 4), view = new DataView(bytes.buffer);
const ascii = (p, s) => [...s].forEach((c, i) => bytes[p + i] = c.charCodeAt(0));
ascii(0, "RIFF"); view.setUint32(4, 36 + n * 4, true); ascii(8, "WAVEfmt ");
view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true);
view.setUint32(24, sr, true); view.setUint32(28, sr * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true);
ascii(36, "data"); view.setUint32(40, n * 4, true);
for (let i = 0; i < n; i++) {
  const s = Math.max(-1, Math.min(1, out[i]));
  view.setInt16(44 + i * 4, s * 32767, true); view.setInt16(46 + i * 4, s * 32767, true);
}
await writeFile(fileURLToPath(new URL("./assets/score.wav", import.meta.url)), bytes);
console.log("wrote video/assets/score.wav");
