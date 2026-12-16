import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { Tx } from '../prisma/prisma.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

// ---------------------------------------------------------------------------
// Accounts and postings (ADR 0031). Debits are positive, credits negative.
// ---------------------------------------------------------------------------

export const ACCOUNTS = {
  /** Money held on the platform's Stripe balance: captured and not yet paid out or refunded. */
  clearing: 'platform_clearing',
  /** What Outpost owes the host for one event. Goes negative if an early payout must be recovered. */
  hostPayable: (eventId: string) => `host_payable:${eventId}`,
  serviceFee: 'revenue:service_fee',
  stripeFees: 'stripe_fees',
  disputes: 'dispute_losses',
  /** Money Outpost paid from outside the provider's balance (a refund settled by hand). */
  outside: 'outside_provider',
} as const;

export type LedgerKind =
  | 'capture'
  | 'refund'
  | 'transfer'
  | 'early_transfer'
  | 'transfer_recovery'
  | 'fee'
  | 'dispute'
  | 'adjustment';

export interface Entry {
  account: string;
  amountCents: number;
}

export interface Posting {
  kind: LedgerKind;
  eventId?: string;
  /** The provider object (charge, refund, transfer...), for reconciliation. */
  externalId?: string;
  /** One posting per money movement, however often a handler runs. */
  idempotencyKey: string;
  occurredAt: Date;
  memo?: string;
  entries: Entry[];
  currency?: string;
}

export class UnbalancedPostingError extends Error {}

/** Drops zero lines and checks the rest sum to zero. The database checks again at commit. */
export function balanced(entries: Entry[]): Entry[] {
  const lines = entries.filter((e) => e.amountCents !== 0);
  for (const e of lines) {
    if (!Number.isInteger(e.amountCents))
      throw new UnbalancedPostingError(`Not whole cents: ${e.account}`);
  }
  const total = lines.reduce((sum, e) => sum + e.amountCents, 0);
  if (total !== 0) throw new UnbalancedPostingError(`Posting is off by ${total} cents`);
  if (lines.length === 1) throw new UnbalancedPostingError('A posting needs two sides');
  return lines;
}

/** A captured payment: the host's share is owed to them, the fee is Outpost's. */
export function capturePosting(
  eventId: string,
  amountCents: number,
  serviceFeeCents: number,
): Entry[] {
  return balanced([
    { account: ACCOUNTS.clearing, amountCents },
    { account: ACCOUNTS.hostPayable(eventId), amountCents: -(amountCents - serviceFeeCents) },
    { account: ACCOUNTS.serviceFee, amountCents: -serviceFeeCents },
  ]);
}

/** Stripe's processing fee on a charge. Outpost pays it out of the service fee. */
export function processingFeePosting(feeCents: number): Entry[] {
  return balanced([
    { account: ACCOUNTS.stripeFees, amountCents: feeCents },
    { account: ACCOUNTS.clearing, amountCents: -feeCents },
  ]);
}

/** Money back to an attendee: `serviceFeeCents` of it comes out of Outpost's fee, the rest from the host's share. */
export function refundPosting(
  eventId: string,
  amountCents: number,
  serviceFeeCents: number,
): Entry[] {
  return balanced([
    { account: ACCOUNTS.hostPayable(eventId), amountCents: amountCents - serviceFeeCents },
    { account: ACCOUNTS.serviceFee, amountCents: serviceFeeCents },
    { account: ACCOUNTS.clearing, amountCents: -amountCents },
  ]);
}

/** A refund the bank returned: `refundPosting` the other way round. */
export function refundReturnedPosting(
  eventId: string,
  amountCents: number,
  serviceFeeCents: number,
): Entry[] {
  return refundPosting(eventId, amountCents, serviceFeeCents).map((e) => ({
    ...e,
    amountCents: -e.amountCents,
  }));
}

/** Who gave the attendee their money when a failed refund was settled by hand. */
export type SettledBy = 'outpost' | 'host';

/**
 * A failed refund the attendee got outside the app. It is charged to the host's
 * share and Outpost's fee like any refund, but nothing left the provider's
 * balance: whoever paid the attendee is owed it instead. For Outpost that is
 * `outside_provider`; a host who paid is owed it on the event, so their payout
 * carries it.
 */
export function refundSettledPosting(
  eventId: string,
  amountCents: number,
  serviceFeeCents: number,
  paidBy: SettledBy,
): Entry[] {
  return balanced([
    ...refundPosting(eventId, amountCents, serviceFeeCents).filter(
      (e) => e.account !== ACCOUNTS.clearing,
    ),
    {
      account: paidBy === 'host' ? ACCOUNTS.hostPayable(eventId) : ACCOUNTS.outside,
      amountCents: -amountCents,
    },
  ]);
}

/** A payout to the host's connected account (early or final). */
export function transferPosting(eventId: string, amountCents: number): Entry[] {
  return balanced([
    { account: ACCOUNTS.hostPayable(eventId), amountCents },
    { account: ACCOUNTS.clearing, amountCents: -amountCents },
  ]);
}

/** Money taken back from the host (a reversal of an early payout). */
export function recoveryPosting(eventId: string, amountCents: number): Entry[] {
  return balanced([
    { account: ACCOUNTS.clearing, amountCents },
    { account: ACCOUNTS.hostPayable(eventId), amountCents: -amountCents },
  ]);
}

/** A dispute takes money off the balance; Outpost carries the loss until it is decided. */
export function disputePosting(amountCents: number): Entry[] {
  return balanced([
    { account: ACCOUNTS.disputes, amountCents },
    { account: ACCOUNTS.clearing, amountCents: -amountCents },
  ]);
}

/** Moves a host's debt on one event onto what they are owed for another (netting). */
export function nettingPosting(
  fromEventId: string,
  toEventId: string,
  amountCents: number,
): Entry[] {
  return balanced([
    { account: ACCOUNTS.hostPayable(toEventId), amountCents },
    { account: ACCOUNTS.hostPayable(fromEventId), amountCents: -amountCents },
  ]);
}

// ---------------------------------------------------------------------------
// Writing and reading
// ---------------------------------------------------------------------------

/**
 * Writes postings to ledger_transactions and ledger_entries. Always inside the
 * caller's transaction, so the money movement and its record commit together.
 */
@Injectable()
export class Ledger {
  /** Returns false when this idempotency key was already posted (nothing is written). */
  async post(tx: Tx, posting: Posting): Promise<boolean> {
    const entries = balanced(posting.entries);
    const id = uuidv7();
    // ON CONFLICT rather than catching a unique violation, which would abort the transaction.
    const inserted = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO ledger_transactions (id, kind, event_id, external_id, idempotency_key, memo, occurred_at)
      VALUES (${id}::uuid, ${posting.kind}::ledger_kind, ${posting.eventId ?? null}::uuid,
              ${posting.externalId ?? null}, ${posting.idempotencyKey}, ${posting.memo ?? null},
              ${posting.occurredAt})
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING id`;
    if (!inserted.length) return false;
    await tx.ledgerEntry.createMany({
      data: entries.map((e) => ({
        transactionId: id,
        account: e.account,
        amountCents: e.amountCents,
        currency: posting.currency ?? 'CAD',
      })),
    });
    return true;
  }

  async balance(db: Tx | PrismaService, account: string): Promise<number> {
    const [row] = await db.$queryRaw<{ total: bigint | null }[]>`
      SELECT sum(amount_cents) AS total FROM ledger_entries WHERE account = ${account}`;
    return Number(row?.total ?? 0);
  }

  /** What Outpost owes the host for an event (credit balance, so the sign is flipped). */
  async owedForEvent(db: Tx | PrismaService, eventId: string): Promise<number> {
    return -(await this.balance(db, ACCOUNTS.hostPayable(eventId)));
  }
}
