import { ManualConnector } from './manual.js';
import type { ConnectorDeps, ConnectorKey, VendorConnector } from './types.js';

export const VENDOR_CONNECTORS: Record<ConnectorKey, (deps: ConnectorDeps) => VendorConnector> = {
  manual: (deps) => new ManualConnector(deps),
};

/** The connector for a stored key, or null for a key this build doesn't know. */
export function connectorFor(key: string, deps: ConnectorDeps): VendorConnector | null {
  return Object.hasOwn(VENDOR_CONNECTORS, key)
    ? VENDOR_CONNECTORS[key as ConnectorKey](deps)
    : null;
}
