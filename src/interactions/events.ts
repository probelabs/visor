import { trace, metrics } from '../telemetry/lazy-otel';
import type { Pending } from './store';

export type Outcome =
  | 'requested'
  | 'delivered'
  | 'delivery_failed'
  | 'accepted'
  | 'resumed'
  | 'resume_failed'
  | 'expired'
  | 'rejected'
  | 'canceled'
  | 'fallback'
  | 'ack'
  | 'updated'
  | 'forgotten';
export function recordInteraction(
  surface: 'slack' | 'teams',
  outcome: Outcome,
  p?: Pending,
  start?: number
) {
  try {
    const now = Date.now();
    const span = trace.getTracer('visor.interactions').startSpan('visor.interaction', {
      attributes: {
        'interaction.surface': surface,
        'interaction.outcome': outcome,
        ...(p ? { 'interaction.source': p.automation ? 'scheduler' : 'chat' } : {}),
        ...(p?.openedAt ? { 'interaction.elapsed_ms': Math.max(0, now - p.openedAt) } : {}),
        ...(outcome === 'accepted' && p?.openedAt
          ? { 'interaction.wait_ms': Math.max(0, now - p.openedAt) }
          : {}),
        ...(start !== undefined ? { 'interaction.duration_ms': Math.max(0, now - start) } : {}),
      },
    });
    span.end();
    const meter = metrics.getMeter('visor.interactions');
    const labels = { surface, outcome };
    meter.createCounter('visor.interaction.total').add(1, labels);
    if (outcome === 'accepted' && p?.openedAt)
      meter
        .createHistogram('visor.interaction.wait_ms')
        .record(Math.max(0, now - p.openedAt), labels);
    if (start !== undefined)
      meter
        .createHistogram('visor.interaction.duration_ms')
        .record(Math.max(0, now - start), labels);
  } catch {
    /* Telemetry cannot block delivery */
  }
}
