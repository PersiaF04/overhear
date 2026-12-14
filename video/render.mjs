// Regenerate the trailer, vertical crop and review sheet. Requires the app capture in assets/.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL(".", import.meta.url));
const renders = join(dir, "renders");
mkdirSync(renders, { recursive: true });
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: dir, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const master = join(renders, "overhear-trailer-master.mp4");
const trailer = join(renders, "overhear-trailer.mp4");

run(process.execPath, [join(dir, "audio.mjs")]);
run(npx, ["-y", "hyperframes@0.10.42", "lint", dir]);
run(npx, ["-y", "hyperframes@0.10.42", "check", dir]);
run(npx, ["-y", "hyperframes@0.10.42", "render", dir, "--output", master, "--fps", "30"]);
// HyperFrames' master bitrate is ~7 Mb/s; re-encode the delivery file under the 50 MB commit limit.
run("ffmpeg", ["-y", "-i", master, "-c:v", "libx264", "-crf", "21", "-preset", "slow", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", trailer]);
run("ffmpeg", ["-y", "-i", trailer, "-vf", "crop=608:1080:656:0,scale=1080:1920", "-c:v", "libx264", "-crf", "21", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", join(renders, "overhear-trailer-9x16.mp4")]);
run("ffmpeg", ["-y", "-i", trailer, "-vf", "fps=1/10,scale=480:-1,tile=3x3", "-frames:v", "1", "-update", "1", join(renders, "contact-sheet.png")]);
const hash = createHash("sha256").update(readFileSync(trailer)).digest("hex");
writeFileSync(join(renders, "sha256.txt"), `${hash}  overhear-trailer.mp4\n`);
console.log(`sha256 ${hash}`);
