import { connectorFor, VENDOR_CONNECTORS } from './registry.js';
import type { ConnectorDeps } from './types.js';

const deps = (): ConnectorDeps & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    sendRequest: async (b) => void calls.push(`request:${b.revision}`),
    sendNotice: async (_b, n) => void calls.push(`notice:${n}`),
  };
};

describe('vendor connector registry', () => {
  it('has only the manual connector, holding by person', () => {
    expect(Object.keys(VENDOR_CONNECTORS)).toEqual(['manual']);
    const c = connectorFor('manual', deps())!;
    expect(c.capabilities).toEqual({
      availability: false,
      holds: 'by_person',
      webhooks: false,
      cancel: true,
    });
  });

  it('returns null for an unknown or inherited key', () => {
    expect(connectorFor('square', deps())).toBeNull();
    expect(connectorFor('toString', deps())).toBeNull();
  });

  it('manual turns every step into an email', async () => {
    const d = deps();
    const c = connectorFor('manual', d)!;
    const b = { bookingId: 'b', revision: 2 };
    expect(await c.placeHold(b)).toEqual({ state: 'awaiting_answer' });
    await c.confirmBooking(b, { people: 9 });
    await c.cancel(b, 'lapsed');
    await c.notify!(b, 'renamed');
    expect(d.calls).toEqual(['request:2', 'notice:go', 'notice:lapsed', 'notice:renamed']);
  });
});
