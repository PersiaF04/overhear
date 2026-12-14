// Regenerate the trailer, vertical crop and review sheet. Requires the app capture in assets/.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL(".", import.meta.url));
const renders = join(dir, "renders");
mkdirSync(renders, { recursive: true });
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: dir, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
// Pass only relative paths: the Windows npx.cmd shim runs through cmd.exe,
// which splits unquoted absolute paths at spaces. cwd above anchors everything.
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const master = "renders/overhear-trailer-master.mp4";
const trailer = "renders/overhear-trailer.mp4";

run(process.execPath, ["audio.mjs"]);
run(process.execPath, ["voice.mjs"]);
run(npx, ["-y", "hyperframes@0.10.42", "lint", "."]);
run(npx, ["-y", "hyperframes@0.10.42", "check", "."]);
run(npx, ["-y", "hyperframes@0.10.42", "render", ".", "--output", master, "--fps", "30"]);
// HyperFrames' master bitrate is ~7 Mb/s; re-encode the delivery file under the 50 MB commit limit.
run("ffmpeg", ["-y", "-i", master, "-c:v", "libx264", "-crf", "21", "-preset", "slow", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", trailer]);
// 9:16 cut: full 16:9 frame over a blurred fill so no caption pixels are lost.
run("ffmpeg", ["-y", "-i", trailer, "-filter_complex", "[0:v]split[a][b];[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,gblur=sigma=40[bg];[b]scale=1080:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2", "-c:v", "libx264", "-crf", "21", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "renders/overhear-trailer-9x16.mp4"]);
// Loudness report for the delivery file (target about -16 LUFS integrated).
run("ffmpeg", ["-hide_banner", "-nostats", "-i", trailer, "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"]);
run("ffmpeg", ["-y", "-i", trailer, "-vf", "fps=1/10,scale=480:-1,tile=3x3", "-frames:v", "1", "-update", "1", "renders/contact-sheet.png"]);
// Comparison cut with the free local Kokoro voice: same picture, captions and mix, only the voice differs.
for (const [voice, suffix] of [["af_heart", "-kokoro"], ["am_michael", "-kokoro-michael"]]) {
  if (!existsSync(join(dir, "assets", `vo${suffix}`, "manifest.json"))) continue;
  run(process.execPath, ["voice.mjs", "--voice", "kokoro", "--kokoro-voice", voice]);
  run("ffmpeg", ["-y", "-i", trailer, "-i", `assets/soundtrack${suffix}.wav`, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", `renders/overhear-trailer${suffix}.mp4`]);
}
const hash = createHash("sha256").update(readFileSync(join(renders, "overhear-trailer.mp4"))).digest("hex");
writeFileSync(join(renders, "sha256.txt"), `${hash}  overhear-trailer.mp4\n`);
console.log(`sha256 ${hash}`);
