import type { PrismaService } from '../prisma/prisma.service.js';

export interface PushMessage {
  title: string;
  body: string;
  /** Where a tap goes in the app, e.g. /e/thursday-soccer-k3m9qa. */
  path: string;
}

export interface PushSender {
  send(userId: string, message: PushMessage): Promise<void>;
}

export const PUSH_SENDER = Symbol('PUSH_SENDER');

/** Outbound calls have a deadline, so a hung service can't stall the worker (WRK-12). */
export const PUSH_TIMEOUT_MS = 10_000;

interface ExpoTicket {
  status: 'ok' | 'error';
  details?: { error?: string };
}

/**
 * Expo's push service, which forwards to APNs and FCM (ADR 0002). Request and
 * response shapes follow Expo's docs; UNVERIFIED until an EAS project and store
 * credentials exist. Tokens the service reports as unregistered are removed.
 */
export class ExpoPushSender implements PushSender {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessToken: string | undefined,
    private readonly log: (message: string) => void,
    private readonly fetch: typeof globalThis.fetch = (input, init) => fetch(input, init),
  ) {}

  async send(userId: string, message: PushMessage): Promise<void> {
    const tokens = await this.prisma.pushToken.findMany({ where: { userId } });
    if (!tokens.length) return;
    // Push is best effort and must never stop the email that follows it, or
    // fail the message and repeat notices already sent (WRK-12): a timeout,
    // an error status and an unexpected body are all logged and dropped.
    let res: Response;
    try {
      res = await this.fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...(this.accessToken && { authorization: `Bearer ${this.accessToken}` }),
        },
        body: JSON.stringify(
          tokens.map((t) => ({
            to: t.token,
            title: message.title,
            body: message.body,
            data: { path: message.path },
            sound: 'default',
          })),
        ),
      });
    } catch (error) {
      this.log(`Push send failed: ${String(error).slice(0, 200)}`);
      return;
    }
    if (!res.ok) {
      this.log(`Push send failed with ${res.status}`);
      return;
    }
    const body = (await res.json().catch(() => null)) as { data?: unknown } | null;
    if (!Array.isArray(body?.data)) {
      this.log('Push send returned no tickets');
      return;
    }
    const data = body.data as ExpoTicket[];
    const gone = tokens.filter((_, i) => data[i]?.details?.error === 'DeviceNotRegistered');
    if (gone.length) {
      await this.prisma.pushToken.deleteMany({ where: { id: { in: gone.map((t) => t.id) } } });
    }
  }
}
