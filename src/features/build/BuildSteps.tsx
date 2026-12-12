// The build's four plain steps as a vertical list: done, now and still to come.
import type { BuildStage, BuildState } from "../../shared/contract.ts";

const STEPS: { id: BuildStage; label: string }[] = [
  { id: "reading", label: "Reading your ideas" },
  { id: "writing", label: "Writing the app" },
  { id: "checking", label: "Checking it" },
  { id: "publishing", label: "Putting it online" },
];

export function BuildSteps({ build }: { build: BuildState }) {
  const done = build.status === "live";
  const stage = build.stage ?? (build.status === "deploying" ? "publishing" : "reading");
  const now = done ? STEPS.length : Math.max(0, STEPS.findIndex((s) => s.id === stage));
  return (
    <ol className="flex flex-col gap-1.5" aria-live="polite" aria-label="Build progress">
      {STEPS.map((s, i) => (
        <li key={s.id} className="flex flex-col gap-1">
          <span className={`flex items-center gap-2 text-sm ${i === now ? "font-semibold" : "text-muted"}`}>
            <StepDot state={i < now ? "done" : i === now ? "now" : "todo"} />
            {s.label}
          </span>
          {i === now && !done && build.step && <span className="ml-6 text-sm text-muted">{build.step}</span>}
          {s.id === "reading" && i <= now && !!build.inputs?.length && (
            <span className="ml-6 flex flex-wrap gap-1">
              {build.inputs.map((t) => (
                <span key={t} className="rounded-sm border border-line bg-ground px-1.5 py-0.5 text-xs">{t}</span>
              ))}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

function StepDot({ state }: { state: "done" | "now" | "todo" }) {
  if (state === "done") return <span className="grid size-4 shrink-0 place-items-center rounded-full bg-air text-[10px] text-white" aria-label="done">✓</span>;
  if (state === "now") return <span className="size-4 shrink-0 rounded-full border-2 border-air motion-safe:animate-pulse" aria-label="in progress" />;
  return <span className="size-4 shrink-0 rounded-full border border-line" aria-label="to come" />;
}
