/**
 * Runs one job at a time and says whether one is running. A second tap can land before the
 * button has re-rendered as busy, and a sheet must not close over a request that has no
 * answer yet, so both ask here instead of the rendered state. A job that fails frees it.
 */
export function oneAtATime() {
  let running = false;
  return {
    running: () => running,
    async run(job: () => Promise<void>): Promise<void> {
      if (running) return;
      running = true;
      try {
        await job();
      } finally {
        running = false;
      }
    },
  };
}
