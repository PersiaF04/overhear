// Voice-over: generate each line with ElevenLabs (only when missing or changed),
// then mix it over the score with the music ducked under the voice, at -16 LUFS.
// The key comes only from ELEVENLABS_API_KEY and is never printed or written.
// Without a key and without clips, the soundtrack is the score alone.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lines } from "./vo-script.mjs";

const dir = fileURLToPath(new URL(".", import.meta.url));
const voDir = join(dir, "assets", "vo");
const manifestPath = join(voDir, "manifest.json");
// "Brian": warm, resonant ElevenLabs narrator; override with ELEVENLABS_VOICE_ID.
const voice = process.env.ELEVENLABS_VOICE_ID || "nPczCjzI2devNBz1zQrb";
const model = "eleven_multilingual_v2";
const settings = { stability: 0.38, similarity_boost: 0.8, style: 0.5, use_speaker_boost: true };
const clip = (i) => `assets/vo/${String(i + 1).padStart(2, "0")}.mp3`;
const run = (args) => {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd: dir, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const seconds = (file) => Number(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { cwd: dir, encoding: "utf8" }).stdout.trim());

mkdirSync(voDir, { recursive: true });
const old = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : { lines: [] };
const stale = lines.map((l, i) => old.voice !== voice || old.lines[i] !== l.text || !existsSync(join(dir, clip(i))));
const key = process.env.ELEVENLABS_API_KEY;
if (stale.some(Boolean) && key) {
  for (const [i, l] of lines.entries()) {
    if (!stale[i]) continue;
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text: l.text, model_id: model, voice_settings: settings,
        previous_text: lines[i - 1]?.text, next_text: lines[i + 1]?.text }),
    });
    if (!res.ok) { console.error(`ElevenLabs line ${i + 1}: HTTP ${res.status}`); process.exit(1); }
    writeFileSync(join(dir, clip(i)), Buffer.from(await res.arrayBuffer()));
    console.log(`voiced line ${i + 1}`);
  }
  writeFileSync(manifestPath, `${JSON.stringify({ voice, model, lines: lines.map((l) => l.text) }, null, 2)}\n`);
}

if (stale.some(Boolean) && !key && existsSync(manifestPath)) console.warn("voice.mjs: script changed but no ELEVENLABS_API_KEY; mixing the old clips");
const voiced = lines.every((_, i) => existsSync(join(dir, clip(i))));
if (!voiced) console.warn("voice.mjs: no ElevenLabs clips and no ELEVENLABS_API_KEY; soundtrack is the score only");
const fades = "afade=t=in:d=1.2,afade=t=out:st=79:d=3";
const out = ["-t", "82", "-ar", "44100", "-ac", "2", "assets/soundtrack.wav"];
if (!voiced) {
  run(["-i", "assets/score.wav", "-af", `${fades},loudnorm=I=-16:TP=-1.5:LRA=11`, ...out]);
} else {
  for (const [i, l] of lines.entries()) {
    const d = seconds(clip(i));
    if (l.at + d > l.until) { console.error(`line ${i + 1} runs ${d.toFixed(2)} s, past its ${(l.until - l.at).toFixed(2)} s window`); process.exit(1); }
  }
  const inputs = lines.flatMap((_, i) => ["-i", clip(i)]);
  const delayed = lines.map((l, i) => `[${i + 1}]aformat=channel_layouts=stereo,adelay=${Math.round(l.at * 1000)}:all=1[v${i}]`);
  const graph = [
    `[0]volume=0.8,${fades}[score]`, ...delayed,
    `${lines.map((_, i) => `[v${i}]`).join("")}amix=inputs=${lines.length}:normalize=0,asplit[vo][key]`,
    // Duck the bed about 9 dB while the voice speaks, and let it swell back between lines.
    "[score][key]sidechaincompress=threshold=0.02:ratio=6:attack=25:release=450:makeup=1[bed]",
    "[bed][vo]amix=inputs=2:normalize=0:duration=first,loudnorm=I=-16:TP=-1.5:LRA=11[mix]",
  ].join(";");
  run(["-i", "assets/score.wav", ...inputs, "-filter_complex", graph, "-map", "[mix]", ...out]);
}
console.log(`wrote video/assets/soundtrack.wav (${voiced ? "voice + ducked score" : "score only"})`);
