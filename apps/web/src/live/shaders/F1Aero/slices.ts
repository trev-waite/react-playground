/** Runs a long job a few milliseconds at a time. The job yields `true` to wait for the next frame. */
export function slices<T>(job: Generator<true | void, T>) {
  let done: { value: T } | undefined;
  return {
    /** Spends up to `ms` on the job, or finishes it, and says whether it is done. */
    run(ms = Infinity) {
      const until = performance.now() + ms;
      while (!done) {
        const step = job.next();
        if (step.done) done = { value: step.value };
        else if (step.value || performance.now() >= until) break;
      }
      return !!done;
    },
    /** What the job returned, once it is done. */
    get result() {
      return done?.value;
    },
  };
}
