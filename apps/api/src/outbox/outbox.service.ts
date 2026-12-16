import { Injectable } from '@nestjs/common';
import type { Tx } from '../prisma/prisma.service.js';
import type { OutboxMessages, OutboxMessageType } from './messages.js';

@Injectable()
export class OutboxService {
  /**
   * Records a message in the caller's transaction, so it exists if and only if
   * the change it describes was committed.
   */
  async add<T extends OutboxMessageType>(
    tx: Tx,
    type: T,
    aggregate: { type: string; id: string },
    payload: OutboxMessages[T],
  ): Promise<void> {
    await tx.outboxMessage.create({
      data: {
        messageType: type,
        aggregateType: aggregate.type,
        aggregateId: aggregate.id,
        payload,
      },
    });
  }

  /** `add` for many messages of one type, in one statement. */
  async addMany<T extends OutboxMessageType>(
    tx: Tx,
    type: T,
    messages: { aggregate: { type: string; id: string }; payload: OutboxMessages[T] }[],
  ): Promise<void> {
    await tx.outboxMessage.createMany({
      data: messages.map((m) => ({
        messageType: type,
        aggregateType: m.aggregate.type,
        aggregateId: m.aggregate.id,
        payload: m.payload,
      })),
    });
  }
}
