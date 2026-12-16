import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { PaymentMethod, User } from '../generated/prisma/client.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { PaymentEngine } from './engine.js';
import { PAYMENT_PROVIDER, type PaymentProvider, type SavedCard } from './provider/types.js';

export interface CardView {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  isDefault: boolean;
}

export function toCardView(m: PaymentMethod): CardView {
  return {
    id: m.id,
    brand: m.brand,
    last4: m.last4,
    expMonth: m.expMonth,
    expYear: m.expYear,
    isDefault: m.isDefault,
  };
}

/** Payment states in which a card is still needed for an upcoming charge. */
const CARD_IN_USE = ['committed', 'hold_pending', 'held', 'hold_failed'] as const;

/**
 * Saved cards (screen 9.4) through SetupIntents: the card is entered in the
 * browser with Stripe.js and never reaches our servers. A card is saved when
 * the browser reports the SetupIntent done (`confirm`) or when the
 * setup_intent.succeeded webhook arrives, whichever is first.
 */
@Injectable()
export class CardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: PaymentEngine,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
  ) {}

  /** The person's provider customer, created on first use (one per person, idempotent). */
  async customerFor(user: User): Promise<string> {
    const provider = this.engine.requireProvider();
    const existing = await this.prisma.paymentCustomer.findUnique({ where: { userId: user.id } });
    if (existing) return existing.providerCustomerId;
    const { id } = await provider.createCustomer(
      { userId: user.id, email: user.email },
      `customer:${user.id}`,
    );
    await this.prisma.paymentCustomer.createMany({
      data: [{ userId: user.id, provider: provider.name, providerCustomerId: id }],
      skipDuplicates: true,
    });
    return id;
  }

  async startSetup(user: User) {
    const provider = this.engine.requireProvider();
    const customerId = await this.customerFor(user);
    // A fresh SetupIntent per "add a card": nothing is charged, so a retried
    // request costing a second, unused SetupIntent is harmless.
    const si = await provider.createSetupIntent(customerId, `setup:${user.id}:${uuidv7()}`);
    return { setupIntentId: si.id, clientSecret: si.clientSecret, provider: provider.name };
  }

  /** The browser finished the SetupIntent: save the card it produced. */
  async confirm(user: User, setupIntentId: string): Promise<CardView> {
    const provider = this.engine.requireProvider();
    const customer = await this.prisma.paymentCustomer.findUnique({ where: { userId: user.id } });
    if (!customer) throw new NotFoundException({ code: 'setup_not_found' });
    const si = await provider.retrieveSetupIntent(setupIntentId);
    if (si.status !== 'succeeded' || !si.card) {
      throw new ConflictException({ code: 'setup_not_finished', status: si.status });
    }
    return toCardView(await this.save(user.id, si.card));
  }

  /** From the setup_intent.succeeded webhook: the customer tells us whose card it is. */
  async saveFromWebhook(providerCustomerId: string, card: SavedCard | undefined) {
    if (!card) return;
    const customer = await this.prisma.paymentCustomer.findUnique({
      where: { providerCustomerId },
    });
    if (!customer) return;
    await this.save(customer.userId, card);
  }

  private async save(userId: string, card: SavedCard): Promise<PaymentMethod> {
    return this.prisma.$transaction(async (tx) => {
      // One person's cards change one at a time (the default flag must stay single).
      await tx.$queryRaw`SELECT user_id FROM payment_customers WHERE user_id = ${userId}::uuid FOR UPDATE`;
      const existing = await tx.paymentMethod.findUnique({
        where: { providerPaymentMethodId: card.providerPaymentMethodId },
      });
      if (existing) return existing;
      const hasDefault = await tx.paymentMethod.count({
        where: { userId, isDefault: true, removedAt: null },
      });
      return tx.paymentMethod.create({
        data: { userId, ...card, isDefault: hasDefault === 0 },
      });
    });
  }

  async list(user: User): Promise<CardView[]> {
    const cards = await this.prisma.paymentMethod.findMany({
      where: { userId: user.id, removedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
    return cards.map(toCardView);
  }

  private async own(tx: Tx | PrismaService, user: User, id: string) {
    const card = await tx.paymentMethod.findUnique({ where: { id } });
    if (!card || card.userId !== user.id || card.removedAt) {
      throw new NotFoundException({ code: 'card_not_found' });
    }
    return card;
  }

  async setDefault(user: User, id: string): Promise<CardView[]> {
    await this.prisma.$transaction(async (tx) => {
      await this.own(tx, user, id);
      await tx.paymentMethod.updateMany({
        where: { userId: user.id, isDefault: true },
        data: { isDefault: false },
      });
      await tx.paymentMethod.update({ where: { id }, data: { isDefault: true } });
    });
    return this.list(user);
  }

  /** A card that an upcoming hold or charge depends on can't be removed until that's settled. */
  async remove(user: User, id: string): Promise<CardView[]> {
    const card = await this.prisma.$transaction(async (tx) => {
      const c = await this.own(tx, user, id);
      const inUse = await tx.participation.count({
        where: {
          paymentMethodId: id,
          status: 'going',
          paymentState: { in: [...CARD_IN_USE] },
          // A spot on an event that is over no longer holds the card: one still
          // `going` then had no captured payment (OQ-21), and the after-event
          // job settles it with the hold it already has.
          event: { status: { notIn: ['completed', 'paid_out'] } },
        },
      });
      if (inUse) throw new ConflictException({ code: 'card_in_use' });
      await tx.paymentMethod.update({
        where: { id },
        data: { removedAt: new Date(), isDefault: false },
      });
      if (c.isDefault) {
        const next = await tx.paymentMethod.findFirst({
          where: { userId: user.id, removedAt: null },
          orderBy: { createdAt: 'desc' },
        });
        if (next)
          await tx.paymentMethod.update({ where: { id: next.id }, data: { isDefault: true } });
      }
      return c;
    });
    // Detaching is tidy-up: the row is already gone from use if the provider is unreachable.
    await this.provider?.detachPaymentMethod(card.providerPaymentMethodId).catch(() => undefined);
    return this.list(user);
  }

  /** The card for a commit: the one asked for, or the default. */
  async forCommit(tx: Tx, user: User, id: string | undefined): Promise<PaymentMethod> {
    const card = id
      ? await tx.paymentMethod.findUnique({ where: { id } })
      : await tx.paymentMethod.findFirst({
          where: { userId: user.id, isDefault: true, removedAt: null },
        });
    if (!card || card.userId !== user.id || card.removedAt) {
      throw new ConflictException({ code: 'card_required' });
    }
    return card;
  }
}
