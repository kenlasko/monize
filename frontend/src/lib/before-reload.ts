/**
 * Work the page has to finish before the app reloads itself: the connection
 * banner reloads as soon as the server answers again, which would drop whatever
 * could not be saved while it was down.
 */

/** Answers false while a reload would still lose something. */
type BeforeReload = () => Promise<boolean>;

const tasks = new Set<BeforeReload>();

/** Returns the way to unregister. */
export function onBeforeAppReload(task: BeforeReload): () => void {
  tasks.add(task);
  return () => {
    tasks.delete(task);
  };
}

/** Whether the page can be reloaded with nothing lost. */
export async function readyForAppReload(): Promise<boolean> {
  const answers = await Promise.all([...tasks].map((task) => task().catch(() => false)));
  return answers.every(Boolean);
}
