// Reconciles the live scene with a new snapshot of approved (server-owned) elements.
// Elements are matched by id, not by position or count, so in-place replacements work.

/** Returns the scene to show: local-only elements kept, then the whole new server snapshot. */
export function reconcileScene<E extends { id: string }>(
  scene: readonly E[],
  serverIds: ReadonlySet<string>,
  next: readonly E[],
) {
  const keep = scene.filter((e) => !serverIds.has(e.id));
  const added = next.filter((e) => !serverIds.has(e.id));
  return { elements: [...keep, ...next], added };
}
