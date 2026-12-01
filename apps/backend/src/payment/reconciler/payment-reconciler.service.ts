import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  lt,
  notInArray,
  or,
} from 'drizzle-orm';
import { DRIZZLE } from '../../db/drizzle.provider';
import type { DbClient } from '../../db/drizzle.provider';
import { OutboxService } from '../../outbox/outbox.service';
import { subscriptionPurchases } from '../../db/schema/subscriptions.schema';
import { SubscriptionActivationService } from '../../subscriptions/subscription-activation.service';
import { paymentAttempts, paymentTransactions } from '../entity';
import { PAYMENT_ISSUED_EVENT } from '../payment.constants';
import { PaymentGatewayRegistry } from '../providers/payment-gateway.registry';
import { RECOVERABLE_FAILURE_CODES, nextTickDelayMs } from './reconcile-policy';
import { ProviderEventRedrive } from './provider-event-redrive.service';
import { runExpireAttempt, runReconcileAttempt } from './run-reconcile-attempt';
import type { ReconcileAttemptResult } from './run-reconcile-attempt';

/** Tick spacing right after a checkout is issued, while the payer is scanning. */
const FAST_INTERVAL_MS = 5 * 1000;
/** How long after issue the fast spacing applies before relaxing to the base one. */
const FAST_WINDOW_MS = 60 * 1000;
/**
 * How often attempts we gave up on (`POLL_EXPIRED` / `POLL_GATEWAY_ERROR` /
 * a clock expiry, `EXPIRED`) are re-asked about. They are not a payer watching
 * a screen, so they never ride the tight loop: late money is picked up within
 * this, not within seconds.
 */
const RECOVERABLE_INTERVAL_MS = 5 * 60 * 1000;
/** Most attempts looked at per tick — bounds provider calls per cycle. */
const BATCH_LIMIT = 100;
/**
 * Most recoverable-failed attempts (we gave up waiting, money may still land)
 * re-checked per pass, on top of the pending ones, so they cannot starve them.
 */
const RECOVERABLE_LIMIT = 50;
/**
 * Slack past a checkout's expiry before failing it, so a payer at the deadline
 * or a callback already in flight lands first. Kept under the web page's 60 s
 * grace.
 */
const EXPIRY_GRACE_MS = 30 * 1000;
/**
 * Wall-clock budget for one pass. A provider that answers slowly must not
 * stretch a tick past the next one: whatever is left is picked up by the next
 * pass, which is why the cursor below matters.
 */
const PASS_DEADLINE_MS = 10 * 1000;
/** Candidates in flight at once. Small on purpose: each one is a provider call. */
const PASS_CONCURRENCY = 3;
/**
 * How long a provider is skipped after one of its attempts errored. A provider
 * outage otherwise turns every pending attempt into a timeout on every pass.
 */
const PROVIDER_BACKOFF_MS = 60 * 1000;
/**
 * How many older pending attempts the keyset tail looks at per pass. The
 * newest-first page above serves the payers watching a screen; this one walks
 * the rest oldest-first so a full page of new checkouts cannot starve them.
 */
const TAIL_LIMIT = 50;

export interface ReconcileSummary {
  /** Unresolved attempts in view this pass. Zero means an empty system. */
  candidates: number;
  checked: number;
  settled: number;
  /** Purchases activated for a payment that had already settled. */
  activated: number;
  abandoned: number;
  errors: number;
  /** Pending attempts that are still unpaid after this pass (they keep the loop tight). */
  pending: number;
  /** Age of the newest of those, `null` when none. */
  newestPendingAgeMs: number | null;
  /** Stale provider events re-enqueued for processing this pass. */
  providerEventsRedriven: number;
  /** Stale provider events that spent their whole re-drive budget and were marked exhausted. */
  providerEventsExhausted: number;
  /** Provider event rows deleted by the hourly retention sweep. */
  providerEventsPurged: number;
  /** The pass ran out of its wall-clock budget with candidates left over. */
  deadlineReached: boolean;
  /** Candidates skipped because their provider is backing off after an error. */
  skippedBackoff: number;
}

/**
 * The one poller for a provider's unresolved attempts, and the guarantee
 * behind "money taken ⇒ plan activated", whatever the app was doing when the
 * payer paid.
 *
 * Demand-driven: issuing a checkout emits `payment.issued`, which `arm()`s the
 * loop at once (tight spacing while the payer is scanning, relaxing as the
 * checkout ages). With nothing pending it falls back to a slow safety sweep
 * rather than a fixed 15 s timer. It reads every unresolved attempt straight
 * from Postgres, asks the provider, and settles through one idempotent path —
 * there is no self-rescheduling BullMQ chain whose one lost link could strand
 * an attempt `pending` while the provider already holds the money.
 *
 * Why this is safe to run on every instance: settlement is version-guarded
 * (`upsertPayment`), the ledger post is keyed on the transaction id, and the
 * `payment.succeeded` event has a dedupe key — a racing second pass loses with
 * a conflict and rolls back whole. The worst case of two instances is one
 * redundant provider call. The event is local and advisory: a checkout issued
 * on another instance is found by this one's next safety sweep.
 *
 * It also revisits attempts we ourselves failed by timeout (`POLL_EXPIRED` /
 * `POLL_GATEWAY_ERROR` for a polled provider, `EXPIRED` for a webhook-only one
 * whose callback never arrived) for a grace window, on the slow
 * `RECOVERABLE_INTERVAL_MS` cadence, so money that arrives late still counts —
 * an attempt is never failed *because* we couldn't see the payment.
 */
@Injectable()
export class PaymentReconciler
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(PaymentReconciler.name);
  private timer: NodeJS.Timeout | undefined;
  /** Epoch ms the timer is set to fire, so `arm()` never pushes a tick later. */
  private nextTickAt = 0;
  private enabled = false;
  private stopped = false;
  private running = false;
  /** Shared by the timer tick and the internal wake-up so they never overlap. */
  private inFlight: Promise<ReconcileSummary> | null = null;
  /** `arm()` arrived mid-pass, whose scan may predate the new attempt. */
  private rearmRequested = false;
  /** When the recoverable-failed tail was last re-asked about. */
  private lastRecoverableCheckAt = 0;
  /**
   * Keyset position for the oldest-first tail: the last row the previous pass
   * looked at. `null` means "start from the oldest again", which is what a
   * short page sets.
   */
  private pendingCursor: { createdAt: Date; id: string } | null = null;
  /** Provider name → epoch ms before which its attempts are skipped. */
  private readonly providerBackoffUntil = new Map<string, number>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DbClient,
    private readonly registry: PaymentGatewayRegistry,
    private readonly outbox: OutboxService,
    private readonly activation: SubscriptionActivationService,
    private readonly configService: ConfigService,
    private readonly providerEventRedrive: ProviderEventRedrive,
  ) {}

  onApplicationBootstrap(): void {
    if (
      this.configService.get<boolean>('payment.reconcilerEnabled') === false
    ) {
      this.logger.log('Payment reconciler disabled by configuration');
      return;
    }

    this.enabled = true;
    this.stopped = false;
    this.logger.log(
      `Payment reconciler started (armed by ${PAYMENT_ISSUED_EVENT}: every ${FAST_INTERVAL_MS}ms for a fresh checkout, ` +
        `${this.intervalMs()}ms while one stays pending, ${this.idleIntervalMs()}ms safety sweep otherwise, ` +
        `providers: ${this.providers().join(', ') || 'none'})`,
    );
    // Don't wait a full interval after boot: a payment made while the app was
    // down is picked up as soon as it is back.
    void this.tick();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  @OnEvent(PAYMENT_ISSUED_EVENT)
  handlePaymentIssued(): void {
    this.arm();
  }

  /**
   * A checkout was just issued: look soon instead of waiting out a slow safety
   * sweep. Never pushes the next pass later, and a pass already in flight is
   * told to come back quickly — its scan may predate the new attempt.
   */
  arm(): void {
    if (!this.enabled || this.stopped) return;
    if (this.running || this.inFlight) {
      this.rearmRequested = true;
      // If the in-flight pass was started by the internal wake-up, no tick is
      // waiting to consume the flag — queue one so the new attempt is seen soon.
      this.schedule(FAST_INTERVAL_MS, { onlyIfSooner: true });
      return;
    }
    this.schedule(FAST_INTERVAL_MS, { onlyIfSooner: true });
  }

  private schedule(
    delayMs: number,
    options: { onlyIfSooner?: boolean } = {},
  ): void {
    const at = Date.now() + delayMs;
    if (options.onlyIfSooner && this.timer && this.nextTickAt <= at) return;
    if (this.timer) clearTimeout(this.timer);
    this.nextTickAt = at;
    this.timer = setTimeout(() => void this.tick(), delayMs);
    this.timer.unref?.();
  }

  /**
   * One timer tick, then re-arms the timer. Never throws, and never overlaps
   * a still-running one.
   *
   * The delay to the next tick comes from what this pass saw
   * (`nextTickDelayMs`): tight while a payer has just been issued a checkout,
   * the base interval while any stays pending, and the slow safety sweep when
   * nothing is. The boot tick above covers downtime, and `arm()` covers a new
   * checkout, so the idle gap only delays the backstop.
   */
  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    let nextDelayMs = this.intervalMs();
    try {
      const summary = await this.runExclusive();
      const didWork = Boolean(
        summary.settled ||
        summary.activated ||
        summary.abandoned ||
        summary.errors,
      );
      nextDelayMs = nextTickDelayMs(
        {
          pending: summary.pending,
          newestPendingAgeMs: summary.newestPendingAgeMs,
          didWork,
        },
        {
          fastIntervalMs: FAST_INTERVAL_MS,
          fastWindowMs: FAST_WINDOW_MS,
          baseIntervalMs: this.intervalMs(),
          idleIntervalMs: this.idleIntervalMs(),
        },
      );
      if (didWork) {
        this.logger.log(
          `Reconcile: checked ${summary.checked}, settled ${summary.settled}, activated ${summary.activated}, abandoned ${summary.abandoned}, errors ${summary.errors}`,
        );
      }
      // A truncated pass means work is waiting: do not fall back to the idle
      // interval just because the processed subset happened to settle.
      if (summary.deadlineReached) {
        nextDelayMs = Math.min(nextDelayMs, this.intervalMs());
      }
    } catch (err) {
      this.logger.error(
        `Reconcile tick failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
      if (this.rearmRequested) {
        this.rearmRequested = false;
        nextDelayMs = Math.min(nextDelayMs, FAST_INTERVAL_MS);
      }
      if (!this.stopped) this.schedule(nextDelayMs);
    }
  }

  /**
   * One pass, deduplicated: the internal wake-up can land while the boot tick
   * is still running (it fires unawaited), and a pinger must not turn that into
   * two provider sweeps. A second caller gets the in-flight promise; once it
   * settles the field clears, so a failure is not sticky.
   */
  runExclusive(): Promise<ReconcileSummary> {
    if (!this.inFlight) {
      this.inFlight = this.runOnce().finally(() => {
        this.inFlight = null;
      });
    }
    return this.inFlight;
  }

  /**
   * One pass over every unresolved attempt: pending ones every time, the
   * recoverable-failed tail only when `RECOVERABLE_INTERVAL_MS` has passed.
   * Exposed for tests and for an operator-triggered run; the timer is just
   * this on a loop.
   */
  async runOnce(): Promise<ReconcileSummary> {
    const summary: ReconcileSummary = {
      candidates: 0,
      checked: 0,
      settled: 0,
      activated: 0,
      abandoned: 0,
      errors: 0,
      pending: 0,
      newestPendingAgeMs: null,
      providerEventsRedriven: 0,
      providerEventsExhausted: 0,
      providerEventsPurged: 0,
      deadlineReached: false,
      skippedBackoff: 0,
    };
    // One pass gets a bounded slice of wall clock: a provider that answers
    // slowly must not make the tick longer than the tick interval.
    const deadline = Date.now() + PASS_DEADLINE_MS;

    // Last hop first: a payment that already settled but whose purchase never
    // activated (the `payment.succeeded` event was consumed by an instance
    // that only notified, or lost) is finished here, with no provider call.
    summary.activated = await this.activateSettledPurchases();
    summary.abandoned += await this.expireWebhookAttempts();

    const now = Date.now();
    // Housekeeping for events whose BullMQ job dead-lettered (and for the
    // ingestion table's own retention). Independent of which providers are
    // polled, so it runs before the provider gate below.
    await this.sweepProviderEvents(summary, now);

    const providers = this.providers();
    if (providers.length === 0) return summary;

    const since = new Date(now - this.latePaymentGraceMs());
    const candidateColumns = {
      id: paymentAttempts.id,
      createdAt: paymentAttempts.createdAt,
      provider: paymentAttempts.provider,
    };
    const baseFilter = and(
      inArray(paymentAttempts.provider, providers),
      isNotNull(paymentAttempts.providerAttemptId),
      gte(paymentAttempts.createdAt, since),
    );

    // Two queries, each newest-first with its own cap. One shared
    // oldest-first LIMIT let a pile of abandoned checkouts (they stay
    // re-checkable for the whole grace window) push the attempt a payer is
    // watching right now past the cut, so the backstop never reached it.
    const pending = await this.db
      .select(candidateColumns)
      .from(paymentAttempts)
      .where(and(baseFilter, eq(paymentAttempts.status, 'pending')))
      .orderBy(desc(paymentAttempts.createdAt))
      .limit(BATCH_LIMIT);

    // Attempts we gave up on are not a payer watching a screen: ask about them
    // on a slow clock of their own, and skip the query entirely in between.
    let recoverable: typeof pending = [];
    if (now - this.lastRecoverableCheckAt >= RECOVERABLE_INTERVAL_MS) {
      this.lastRecoverableCheckAt = now;
      recoverable = await this.db
        .select(candidateColumns)
        .from(paymentAttempts)
        .where(
          and(
            baseFilter,
            eq(paymentAttempts.status, 'failed'),
            inArray(paymentAttempts.failureCode, [
              ...RECOVERABLE_FAILURE_CODES,
            ]),
          ),
        )
        .orderBy(desc(paymentAttempts.createdAt))
        .limit(RECOVERABLE_LIMIT);
    }

    summary.candidates = pending.length + recoverable.length;

    // Pending first: those are the payers still waiting.
    await this.processCandidates(pending, summary, deadline, {
      countPending: true,
    });

    // The newest-first page serves the payers watching a screen. When it came
    // back full, older pending attempts exist that it never reached, so walk
    // them oldest-first from a keyset cursor; a short page means the whole set
    // was covered and the cursor wraps on the next pass.
    if (pending.length === BATCH_LIMIT) {
      const tail = await this.tailPending(
        baseFilter,
        pending.map((candidate) => candidate.id),
      );
      summary.candidates += tail.length;
      await this.processCandidates(tail, summary, deadline);
      // Advance only for rows this pass actually finished. A pass that ran out
      // of budget re-reads the same page instead of skipping it.
      if (!summary.deadlineReached) {
        const last = tail[tail.length - 1];
        this.pendingCursor =
          tail.length < TAIL_LIMIT || !last
            ? null
            : { createdAt: last.createdAt, id: last.id };
      }
    }

    await this.processCandidates(recoverable, summary, deadline);

    // Settling enqueued `payment.succeeded` rows (activation + notification);
    // wake the outbox rather than leave them to its poll fallback.
    if (summary.settled > 0) this.outbox.wakeupAfterCommit();

    return summary;
  }

  /**
   * Isolated so a housekeeping failure (a Redis outage while re-driving, a
   * retention delete timing out) never stops the payment sweep that follows.
   */
  private async sweepProviderEvents(
    summary: ReconcileSummary,
    now: number,
  ): Promise<void> {
    try {
      const sweep = await this.providerEventRedrive.sweep(now);
      summary.providerEventsRedriven = sweep.redriven;
      summary.providerEventsExhausted = sweep.exhausted;
      summary.providerEventsPurged = sweep.purged;
    } catch (err) {
      this.logger.warn(
        `Provider event sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Runs candidates with a small concurrency and a shared deadline. A worker
   * stops taking new work once the budget is spent; whatever is left is picked
   * up by the next pass (the tail cursor guarantees it is not the same set).
   */
  private async processCandidates(
    candidates: { id: string; createdAt: Date; provider: string }[],
    summary: ReconcileSummary,
    deadline: number,
    options: { countPending?: boolean } = {},
  ): Promise<void> {
    const queue = [...candidates];
    const worker = async (): Promise<void> => {
      for (;;) {
        const candidate = queue.shift();
        if (!candidate) return;
        if (Date.now() >= deadline) {
          summary.deadlineReached = true;
          return;
        }
        const backoffUntil = this.providerBackoffUntil.get(candidate.provider);
        if (backoffUntil && backoffUntil > Date.now()) {
          summary.skippedBackoff += 1;
          continue;
        }
        const outcome = await this.reconcileCandidate(candidate.id, summary);
        if (outcome === 'error' && candidate.provider) {
          // One timeout is a signal about the provider, not about this
          // attempt: stop asking it for a while so a slow provider cannot
          // spend the whole budget on every pass.
          this.providerBackoffUntil.set(
            candidate.provider,
            Date.now() + PROVIDER_BACKOFF_MS,
          );
        }
        if (
          options.countPending &&
          (outcome === 'still_pending' || outcome === 'error')
        ) {
          const ageMs = Date.now() - candidate.createdAt.getTime();
          summary.pending += 1;
          summary.newestPendingAgeMs = Math.min(
            summary.newestPendingAgeMs ?? ageMs,
            ageMs,
          );
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(PASS_CONCURRENCY, queue.length) }, worker),
    );
  }

  /**
   * Oldest-first keyset page over the pending attempts the newest-first page
   * did not reach. `excludeIds` are the rows this pass already handled, so a
   * pending set of exactly `BATCH_LIMIT` does not make the tail re-ask them.
   * The caller advances the cursor after the page is processed.
   */
  private async tailPending(
    baseFilter: ReturnType<typeof and>,
    excludeIds: string[],
  ): Promise<{ id: string; createdAt: Date; provider: string }[]> {
    const cursor = this.pendingCursor;
    const afterCursor = cursor
      ? or(
          gt(paymentAttempts.createdAt, cursor.createdAt),
          and(
            eq(paymentAttempts.createdAt, cursor.createdAt),
            gt(paymentAttempts.id, cursor.id),
          ),
        )
      : undefined;

    return this.db
      .select({
        id: paymentAttempts.id,
        createdAt: paymentAttempts.createdAt,
        provider: paymentAttempts.provider,
      })
      .from(paymentAttempts)
      .where(
        and(
          baseFilter,
          eq(paymentAttempts.status, 'pending'),
          afterCursor,
          excludeIds.length > 0
            ? notInArray(paymentAttempts.id, excludeIds)
            : undefined,
        ),
      )
      .orderBy(asc(paymentAttempts.createdAt), asc(paymentAttempts.id))
      .limit(TAIL_LIMIT);
  }

  private async reconcileCandidate(
    paymentAttemptId: string,
    summary: ReconcileSummary,
  ): Promise<ReconcileAttemptResult> {
    summary.checked += 1;
    const outcome = await runReconcileAttempt(
      {
        db: this.db,
        registry: this.registry,
        outbox: this.outbox,
        logger: this.logger,
      },
      {
        paymentAttemptId,
        abandonPendingAfterMs: this.pendingAbandonMs(),
        expiryGraceMs: EXPIRY_GRACE_MS,
      },
    );
    if (outcome === 'succeeded') summary.settled += 1;
    else if (outcome === 'abandoned') summary.abandoned += 1;
    else if (outcome === 'error') summary.errors += 1;
    return outcome;
  }

  /**
   * Activates every subscription purchase whose payment has already settled
   * but which is still `pending`. `activatePaidPurchase` re-verifies owner,
   * amount and currency and is a no-op once the purchase is paid, so this is
   * safe to repeat every tick and to race with the outbox handler.
   */
  private async activateSettledPurchases(): Promise<number> {
    const stuck = await this.db
      .select({
        purchaseId: subscriptionPurchases.id,
        paymentTransactionId: paymentTransactions.id,
        customerId: paymentTransactions.customerId,
        amount: paymentTransactions.amount,
        currency: paymentTransactions.currency,
      })
      .from(subscriptionPurchases)
      .innerJoin(
        paymentTransactions,
        eq(paymentTransactions.id, subscriptionPurchases.paymentTransactionId),
      )
      .where(
        and(
          eq(subscriptionPurchases.status, 'pending'),
          eq(paymentTransactions.status, 'succeeded'),
        ),
      )
      .limit(BATCH_LIMIT);

    let activated = 0;
    for (const row of stuck) {
      try {
        const result = await this.activation.activatePaidPurchase(row);
        if (result.status === 'activated') {
          activated += 1;
          this.logger.log(
            `Activated purchase ${row.purchaseId} for settled payment ${row.paymentTransactionId}`,
          );
        } else if (
          result.status === 'payment_mismatch' ||
          result.status === 'needs_refund' ||
          result.status === 'not_found'
        ) {
          this.logger.warn(
            `Settled payment ${row.paymentTransactionId} cannot activate purchase ${row.purchaseId} (${result.status}) — needs manual review`,
          );
        }
      } catch (err) {
        this.logger.warn(
          `Activation of purchase ${row.purchaseId} failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return activated;
  }

  /**
   * Fails pending attempts whose stored `expiresAt` has passed, for providers
   * that are NOT polled: a provider rejects payment after the checkout's
   * lifetime, so there is nothing to ask — this only closes our side. With the
   * default `PAYMENT_RECONCILE_PROVIDERS` (both providers) this selects
   * nothing; it still covers a provider left out of the poll set, whose lost
   * callback would otherwise stay `pending` forever. Database only, never a
   * provider call.
   */
  private async expireWebhookAttempts(): Promise<number> {
    const polled = this.providers();
    const cutoff = new Date(Date.now() - EXPIRY_GRACE_MS);
    const expired = await this.db
      .select({ id: paymentAttempts.id })
      .from(paymentAttempts)
      .innerJoin(
        paymentTransactions,
        eq(paymentTransactions.id, paymentAttempts.paymentTransactionId),
      )
      .where(
        and(
          eq(paymentAttempts.status, 'pending'),
          isNotNull(paymentTransactions.expiresAt),
          lt(paymentTransactions.expiresAt, cutoff),
          polled.length > 0
            ? notInArray(paymentAttempts.provider, polled)
            : undefined,
        ),
      )
      .orderBy(asc(paymentTransactions.expiresAt))
      .limit(BATCH_LIMIT);

    let count = 0;
    for (const row of expired) {
      const outcome = await runExpireAttempt(
        { db: this.db, logger: this.logger },
        row.id,
      );
      if (outcome === 'expired') count += 1;
    }
    return count;
  }

  private providers(): string[] {
    return this.configService.get<string[]>('payment.reconcileProviders') ?? [];
  }

  private intervalMs(): number {
    return (
      this.configService.get<number>('payment.reconcileIntervalMs') ?? 15_000
    );
  }

  private idleIntervalMs(): number {
    return (
      this.configService.get<number>('payment.reconcileIdleIntervalMs') ??
      60_000
    );
  }

  private pendingAbandonMs(): number {
    return (
      this.configService.get<number>('payment.pendingAbandonMs') ??
      15 * 60 * 1000
    );
  }

  private latePaymentGraceMs(): number {
    return (
      this.configService.get<number>('payment.latePaymentGraceMs') ??
      24 * 60 * 60 * 1000
    );
  }
}
