// Reconciles the live scene with a new snapshot of approved (server-owned) elements.
// Elements are matched by id, not by position or count, so in-place replacements work.
// A bound label's identity is its shape's (containerId): a surviving id means unchanged
// content — revisions mint new ids — so the scene version is kept, which preserves
// local edits and the label bindings of approved shapes.

type El = { id: string; containerId?: string | null };

/** Returns the scene to show and which elements are new (for scroll-to-content). */
export function reconcileScene<E extends El>(scene: readonly E[], serverIds: ReadonlySet<string>, next: readonly E[]) {
  const nextIds = new Set(next.map((e) => e.id));
  const rootOf = (e: E) => e.containerId ?? e.id;
  const owned = (e: E) => serverIds.has(rootOf(e));
  // New trees only: a fresh label for a surviving shape stays out — the scene's copy is kept.
  const added = next.filter((e) => !owned(e));
  const elements: E[] = [];
  let inserted = false;
  for (const e of scene) {
    if (owned(e) && !nextIds.has(rootOf(e))) {
      // Removed server element: a revision's new elements land where its drawing was.
      if (!inserted) { elements.push(...added); inserted = true; }
      continue;
    }
    elements.push(e);
  }
  if (!inserted) {
    // Nothing removed: after the last server element, so local annotations stay on top.
    const lastServer = elements.reduce((i, e, idx) => (owned(e) ? idx : i), -1);
    elements.splice(lastServer + 1, 0, ...added);
  }
  return { elements, added };
}
