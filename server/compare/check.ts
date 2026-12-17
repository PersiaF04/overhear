// #234 item 8: what CI asserts after the demo went through both modes on the fake model (compare-engines --check).
// The fake model answers every agent turn with "nothing to add", so these check the plumbing, not the drawings.
import type { UsageLine } from "../../src/shared/contract.ts";
import type { ModeResult } from "./report.ts";

const sum = (ls: UsageLine[], k: "runs" | "skipped", agent?: string) => ls.filter((l) => !agent || l.agent === agent).reduce((n, l) => n + l[k], 0);

/** Plain-words problems; empty when full mode runs every agent and lean gates the drawing agents and calls the model less. */
export function checkModes(results: Pick<ModeResult, "engine" | "lines">[]): string[] {
  const ai = results.find((r) => r.engine === "ai")?.lines, lean = results.find((r) => r.engine === "lean")?.lines;
  if (!ai || !lean) return ["both modes must run"];
  const problems: string[] = [];
  for (const [mode, ls] of [["ai", ai], ["lean", lean]] as const) if (!sum(ls, "runs", "scribe")) problems.push(`${mode}: the Scribe never ran`);
  for (const agent of ["sketcher", "architect"]) if (!sum(ai, "runs", agent)) problems.push(`ai: the ${agent} never ran`);
  if (sum(ai, "skipped")) problems.push("ai: the lean gate skipped runs in full mode");
  if (!sum(lean, "skipped")) problems.push("lean: the gate skipped nothing");
  if (sum(lean, "runs") >= sum(ai, "runs")) problems.push(`lean: ${sum(lean, "runs")} model calls, not fewer than ai's ${sum(ai, "runs")}`);
  if (sum(lean, "runs", "recap")) problems.push("lean: the recap called the model instead of using its template");
  return problems;
}
