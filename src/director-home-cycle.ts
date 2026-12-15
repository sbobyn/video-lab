// One cancellable timeout for the home showcase. Paused or hidden previews do not poll.
export function homeCycle(o: {
  period: number;
  advance(): void;
  schedule(fn: () => void, ms: number): number;
  cancel(id: number): void;
}) {
  let timer: number | null = null, paused = false, hidden = false, disposed = false;
  const stop = () => { if (timer !== null) o.cancel(timer); timer = null; };
  const restart = () => {
    stop();
    if (paused || hidden || disposed) return;
    timer = o.schedule(() => { timer = null; o.advance(); restart(); }, o.period);
  };
  return {
    restart,
    pause(on: boolean) { paused = on; restart(); },
    hidden(on: boolean) { hidden = on; restart(); },
    dispose() { disposed = true; stop(); },
  };
}
