/**
 * Work the page has to finish before the app reloads itself: the connection
 * banner reloads as soon as the server answers again, which would drop whatever
 * could not be saved while it was down.
 */

/**
 * `later`: a reload now would lose something that can still be saved.
 * `never`: it would lose something the server will not take.
 */
export type ReloadReadiness = 'ready' | 'later' | 'never';
type BeforeReload = () => Promise<ReloadReadiness>;

const tasks = new Set<BeforeReload>();

/** Returns the way to unregister. */
export function onBeforeAppReload(task: BeforeReload): () => void {
  tasks.add(task);
  return () => {
    tasks.delete(task);
  };
}

/** Whether the page can be reloaded with nothing lost. */
export async function readyForAppReload(): Promise<ReloadReadiness> {
  const answers = await Promise.all(
    [...tasks].map((task) => task().catch((): ReloadReadiness => 'later')),
  );
  return (['never', 'later'] as const).find((answer) => answers.includes(answer)) ?? 'ready';
}
