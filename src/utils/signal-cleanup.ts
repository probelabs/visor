// WorktreeManager owns the process exit on SIGINT/SIGTERM. Run pending
// cleanup there so the process cannot exit while these requests are in flight.
const pending = new Map<string, () => Promise<unknown>>();
let draining: Promise<void> | undefined;
export function onInterrupt(id: string, cleanup: () => Promise<unknown>): void {
  pending.set(id, cleanup);
}
export function offInterrupt(id: string): void {
  pending.delete(id);
}
export function drainOnInterrupt(): Promise<void> {
  if (draining) return draining;
  if (!pending.size) return Promise.resolve();
  const cleanup = [...pending.values()];
  pending.clear();
  draining = (async () => {
    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race([
        Promise.allSettled(cleanup.map(fn => Promise.resolve().then(fn))),
        new Promise<undefined>(resolve => {
          timer = setTimeout(() => resolve(undefined), 4000);
        }),
      ]);
      if (!result || result.some(item => item.status === 'rejected'))
        console.warn('Some interrupt cleanup requests did not finish successfully');
    } finally {
      clearTimeout(timer);
      draining = undefined;
    }
  })();
  return draining;
}
