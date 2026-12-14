// Voice-over: generate each line with ElevenLabs (only when missing or changed),
// then mix it over the score with the music ducked under the voice, at -16 LUFS.
// The key comes only from ELEVENLABS_API_KEY and is never printed or written.
// Without a key and without clips, the soundtrack is the score alone.
// `--voice kokoro` instead voices the same script locally and for free with Kokoro-82M
// (`hyperframes tts`, voice af_heart; `--kokoro-voice am_michael` for another) into assets/vo-kokoro/ and soundtrack-kokoro.wav;
// each Kokoro line is levelled to its ElevenLabs line so the mix is otherwise identical.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lines } from "./vo-script.mjs";

const dir = fileURLToPath(new URL(".", import.meta.url));
const kokoro = process.argv.includes("--voice") && process.argv[process.argv.indexOf("--voice") + 1] === "kokoro";
const arg = (k) => process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined;
const kokoroVoice = arg("--kokoro-voice") ?? "af_heart";
// af_heart is the main Kokoro cut; any other Kokoro voice gets its own suffix (am_michael -> -michael).
const suffix = kokoro ? (kokoroVoice === "af_heart" ? "-kokoro" : `-kokoro-${kokoroVoice.split("_")[1]}`) : "";
const sub = `vo${suffix}`;
const voDir = join(dir, "assets", sub);
const manifestPath = join(voDir, "manifest.json");
// "Brian": warm, resonant ElevenLabs narrator; override with ELEVENLABS_VOICE_ID.
const voice = kokoro ? kokoroVoice : process.env.ELEVENLABS_VOICE_ID || "nPczCjzI2devNBz1zQrb";
const model = kokoro ? "kokoro-82m" : "eleven_multilingual_v2";
const settings = { stability: 0.38, similarity_boost: 0.8, style: 0.5, use_speaker_boost: true };
const name = (i) => `${String(i + 1).padStart(2, "0")}.mp3`;
const clip = (i) => `assets/${sub}/${name(i)}`;
const run = (args) => {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd: dir, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
// Spoken length of a clip: its duration minus any trailing silence (ElevenLabs pads ~0.5 s).
const seconds = (file) => {
  const log = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af", "silencedetect=n=-45dB:d=0.15", "-f", "null", "-"], { cwd: dir, encoding: "utf8" }).stderr;
  const total = Number(/Duration: (\d+):(\d+):([\d.]+)/.exec(log).slice(1).reduce((s, v) => s * 60 + Number(v), 0));
  const starts = [...log.matchAll(/silence_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  return starts.length && (ends.length < starts.length || ends.at(-1) >= total - 0.05) ? starts.at(-1) : total;
};

// Integrated loudness from ebur128's closing summary (per-frame lines also carry "I:").
const lufs = (file) => Number(/Summary:[\s\S]*?I:\s+(-?[\d.]+) LUFS/.exec(spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128", "-f", "null", "-"], { cwd: dir, encoding: "utf8" }).stderr)?.[1] ?? -18);

mkdirSync(voDir, { recursive: true });
const old = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : { lines: [] };
const stale = lines.map((l, i) => old.voice !== voice || old.lines[i] !== l.text || !existsSync(join(dir, clip(i))));
const key = process.env.ELEVENLABS_API_KEY;
if (kokoro && stale.some(Boolean)) {
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  for (const [i, l] of lines.entries()) {
    if (!stale[i]) continue;
    const wav = `assets/${sub}/tmp.wav`, ref = `assets/vo/${name(i)}`;
    const t = spawnSync(npx, ["-y", "hyperframes@0.10.42", "tts", `"${l.text}"`, "--voice", voice, "--output", wav], { cwd: dir, stdio: "inherit", shell: process.platform === "win32" });
    if (t.status !== 0) process.exit(t.status ?? 1);
    const level = existsSync(join(dir, ref)) ? lufs(ref) : -18;
    run(["-i", wav, "-af", `loudnorm=I=${level}:TP=-1.5`, "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "128k", clip(i)]);
    rmSync(join(dir, wav));
    console.log(`voiced line ${i + 1} (kokoro)`);
  }
  writeFileSync(manifestPath, `${JSON.stringify({ voice, model, lines: lines.map((l) => l.text) }, null, 2)}\n`);
} else if (!kokoro && stale.some(Boolean) && key) {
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

if (!kokoro && stale.some(Boolean) && !key && existsSync(manifestPath)) console.warn("voice.mjs: script changed but no ELEVENLABS_API_KEY; mixing the old clips");
const voiced = lines.every((_, i) => existsSync(join(dir, clip(i))));
if (!voiced) console.warn("voice.mjs: no ElevenLabs clips and no ELEVENLABS_API_KEY; soundtrack is the score only");
const fades = "afade=t=in:d=1.2,afade=t=out:st=79:d=3";
const soundtrack = `assets/soundtrack${suffix}.wav`;
const out = ["-t", "82", "-ar", "44100", "-ac", "2", soundtrack];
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
    `[0]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,volume=0.8,${fades}[score]`, ...delayed,
    `${lines.map((_, i) => `[v${i}]`).join("")}amix=inputs=${lines.length}:normalize=0,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,apad,asplit[vo][key]`,
    // Duck the bed about 9 dB while the voice speaks, and let it swell back between lines.
    "[score][key]sidechaincompress=threshold=0.02:ratio=6:attack=25:release=450:makeup=1[bed]",
    "[bed][vo]amix=inputs=2:normalize=0:duration=first,loudnorm=I=-16:TP=-1.5:LRA=11[mix]",
  ].join(";");
  run(["-i", "assets/score.wav", ...inputs, "-filter_complex", graph, "-map", "[mix]", ...out]);
}
console.log(`wrote video/${soundtrack} (${voiced ? "voice + ducked score" : "score only"})`);
