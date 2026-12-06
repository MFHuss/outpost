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
  ) {}

  async send(userId: string, message: PushMessage): Promise<void> {
    const tokens = await this.prisma.pushToken.findMany({ where: { userId } });
    if (!tokens.length) return;
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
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
    if (!res.ok) {
      this.log(`Push send failed with ${res.status}`);
      return;
    }
    const { data } = (await res.json()) as { data: ExpoTicket[] };
    const gone = tokens.filter((_, i) => data[i]?.details?.error === 'DeviceNotRegistered');
    if (gone.length) {
      await this.prisma.pushToken.deleteMany({ where: { id: { in: gone.map((t) => t.id) } } });
    }
  }
}
