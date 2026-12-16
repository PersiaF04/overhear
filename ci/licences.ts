// Licence gate (#234): every production dependency (npm and voice/ pip) must carry a licence on the
// allow list in ci/licences.json, or be a reviewed exception there. Copyleft, non-commercial and
// unknown licences fail. Usage: node ci/licences.ts <license-checker.json> [<pip-licenses.json> ...]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Policy = { allow: string[]; exceptions: Record<string, string> };
export type Dep = { name: string; version: string; licence: string };

/** SPDX-ish: "A OR B" needs one side allowed, "A AND B" (or pip's "A; B") needs both. A guessed "MIT*" is unknown. */
export function permitted(licence: string, allow: string[]): boolean {
  const ok = new Set(allow.map((a) => a.toLowerCase()));
  const expr = licence.replace(/[()]/g, "").trim();
  return expr.split(/\s+OR\s+/i).some((alt) => alt.split(/\s+AND\s+|;\s*/i).every((l) => ok.has(l.trim().toLowerCase())));
}

/** license-checker-rseidelsohn --json: { "name@version": { licenses: string | string[] } }. */
export function fromNpm(json: Record<string, { licenses?: string | string[] }>): Dep[] {
  return Object.entries(json).map(([key, v]) => {
    const at = key.lastIndexOf("@");
    return { name: key.slice(0, at), version: key.slice(at + 1), licence: [v.licenses ?? "UNKNOWN"].flat().join(" AND ") };
  });
}

/** pip-licenses --format=json: [{ Name, Version, License }]. */
export function fromPip(json: { Name: string; Version: string; License: string }[]): Dep[] {
  return json.map((p) => ({ name: p.Name, version: p.Version, licence: p.License || "UNKNOWN" }));
}

export function violations(deps: Dep[], policy: Policy): string[] {
  return deps
    .filter((d) => !(d.name in policy.exceptions) && !permitted(d.licence, policy.allow))
    .map((d) => `${d.name}@${d.version}: licence "${d.licence}" is not on the allow list in ci/licences.json`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const policy: Policy = JSON.parse(readFileSync(new URL("./licences.json", import.meta.url), "utf8"));
  const deps = process.argv.slice(2).flatMap((file) => {
    const json = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(json) ? fromPip(json) : fromNpm(json);
  });
  const bad = violations(deps, policy);
  for (const line of bad) console.error(`::error title=Licence check::${line}`);
  console.log(`${deps.length} dependencies checked, ${bad.length} not allowed.`);
  if (bad.length) {
    console.error("Replace the package, or if its licence is commercial-safe add it to ci/licences.json with a reason (docs/ci.md).");
    process.exit(1);
  }
}
