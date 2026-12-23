import { ConflictException, Inject, Injectable } from '@nestjs/common';
import {
  currentPolicy,
  POLICY_DOCUMENTS,
  type PolicyAcceptanceInput,
  type PolicyDocument,
  type PolicyRegistry,
  type PolicyStatus,
} from '@outpost/validation';
import { refuseInactive } from '../common/refuse-inactive.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** The published versions (packages/validation/src/policies.ts). Tests publish fake ones. */
export const POLICY_REGISTRY = Symbol('POLICY_REGISTRY');

type Db = Prisma.TransactionClient | PrismaService;

/** A version checked against the registry, ready to store. */
export interface CheckedAcceptance {
  document: PolicyDocument;
  version: string;
  sha256: string;
}

export interface PolicyHistoryRow {
  document: PolicyDocument;
  version: string;
  acceptedAt: Date;
}

const policyChanged = () => new ConflictException({ code: 'policy_changed' });

/**
 * Policy acceptance records (ADR 0052, SOC-APP-06). Dormant until a version is
 * published: with an empty registry nobody is asked and nothing is stored, and
 * every route that existed before behaves as it did. Only `GET /v1/me/policies`
 * still queries the table, for a history that is empty.
 */
@Injectable()
export class PoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(POLICY_REGISTRY) private readonly registry: PolicyRegistry,
  ) {}

  /** The current version of each published document, in a fixed order. */
  private published() {
    return POLICY_DOCUMENTS.flatMap((document) => {
      const current = currentPolicy(this.registry, document);
      return current ? [{ document, current }] : [];
    });
  }

  /** One entry per published document; `[]` while nothing is published. */
  async statusFor(userId: string, db: Db = this.prisma): Promise<PolicyStatus[]> {
    const published = this.published();
    if (!published.length) return [];
    const rows = await db.policyAcceptance.findMany({
      where: { userId, document: { in: published.map((p) => p.document) } },
      select: { document: true, version: true },
    });
    return published.map(({ document, current }) => {
      const accepted = new Set(rows.filter((r) => r.document === document).map((r) => r.version));
      // The newest registry version they agreed to; a version no longer listed counts for nothing.
      const newest = [...this.registry[document]].reverse().find((v) => accepted.has(v.version));
      return {
        document,
        version: current.version,
        summary: current.summary,
        acceptedVersion: newest?.version ?? null,
      };
    });
  }

  async history(userId: string): Promise<PolicyHistoryRow[]> {
    return this.prisma.policyAcceptance.findMany({
      where: { userId },
      orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }],
      select: { document: true, version: true, acceptedAt: true },
    });
  }

  /**
   * Checks what a client says the person agreed to. Every entry must be the
   * current version of a published document, otherwise 409 `policy_changed`.
   * With `requireAll`, every published document must be in the list too (the
   * sign-up step). While nothing is published and `requireAll` is set, the list
   * is ignored and nothing is stored.
   */
  check(
    accepted: readonly PolicyAcceptanceInput[] | undefined,
    { requireAll }: { requireAll: boolean },
  ): CheckedAcceptance[] {
    const published = this.published();
    if (requireAll && !published.length) return [];
    const list = accepted ?? [];
    const out: CheckedAcceptance[] = [];
    for (const item of list) {
      const p = published.find((x) => x.document === item.document);
      if (!p || p.current.version !== item.version) throw policyChanged();
      if (!out.some((o) => o.document === item.document)) {
        out.push({ document: item.document, version: item.version, sha256: p.current.sha256 });
      }
    }
    if (requireAll && published.some((p) => !out.some((o) => o.document === p.document))) {
      throw policyChanged();
    }
    return out;
  }

  /** Stores the checked versions; repeats are harmless. Each new row writes `policy.accepted`. */
  async record(tx: Prisma.TransactionClient, userId: string, items: CheckedAcceptance[]) {
    if (!items.length) return;
    const created = await tx.policyAcceptance.createManyAndReturn({
      data: items.map((i) => ({
        userId,
        document: i.document,
        version: i.version,
        contentSha256: i.sha256,
      })),
      skipDuplicates: true,
      select: { document: true, version: true },
    });
    if (!created.length) return;
    await tx.auditLogEntry.createMany({
      data: created.map((c) => ({
        actorId: userId,
        action: 'policy.accepted',
        subjectType: 'user',
        subjectId: userId,
        metadata: { document: c.document, version: c.version },
      })),
    });
  }

  /** `POST /v1/me/policies`. */
  async accept(userId: string, accepted: readonly PolicyAcceptanceInput[]) {
    const items = this.check(accepted, { requireAll: false });
    await this.prisma.$transaction(async (tx) => {
      // Account deletion updates this row before it deletes the acceptances, so
      // either it finds the row stored here, or this finds the account gone.
      const [locked] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
      refuseInactive(locked?.status);
      await this.record(tx, userId, items);
    });
    return this.overview(userId);
  }

  /** `GET /v1/me/policies`. */
  async overview(userId: string) {
    const [current, history] = await Promise.all([this.statusFor(userId), this.history(userId)]);
    return { current, history };
  }
}
