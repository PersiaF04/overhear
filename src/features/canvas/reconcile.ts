// Reconciles the live scene with a new snapshot of approved (server-owned) elements.
// Elements are matched by id, not by position or count, so in-place replacements work.
// A surviving id means unchanged content — revisions mint new ids — so the scene
// version is kept, which preserves local moves and deletes of approved shapes.

/** Returns the scene to show: kept elements stay in place; new elements land on top of the drawing stack, under any later local annotation. */
export function reconcileScene<E extends { id: string }>(
  scene: readonly E[],
  serverIds: ReadonlySet<string>,
  next: readonly E[],
) {
  const nextIds = new Set(next.map((e) => e.id));
  const keep = scene.filter((e) => !serverIds.has(e.id) || nextIds.has(e.id));
  const added = next.filter((e) => !serverIds.has(e.id));
  const lastServer = keep.reduce((i, e, idx) => (serverIds.has(e.id) ? idx : i), -1);
  const elements = [...keep.slice(0, lastServer + 1), ...added, ...keep.slice(lastServer + 1)];
  return { elements, added };
}
