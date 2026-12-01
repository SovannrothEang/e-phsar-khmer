import { Effect, Layer } from 'effect';
import { DbClientTag } from '../../../../db/db.provider';
import { PaymentGatewayRegistryTag } from '../../../providers/payment-gateway-registry.provider';
import { RECOVERABLE_FAILURE_CODES } from '../../../reconciler/reconcile-policy';
import { processProviderEvent } from './process-provider-event.use-case';

/**
 * `effect` is ESM-only, so Jest cannot load it — the same constraint every
 * other payment spec works around (see `payment-reconciler.service.spec.ts`,
 * which mocks the Promise boundary instead). `processProviderEvent` is written
 * entirely in generators, so this is a deliberately small CJS stand-in for the
 * subset it and `db.provider` use: succeed/fail values, `gen`/`fn`,
 * `tryPromise`/`promise`, service tags and `provide`, plus the Exit shape
 * `runInTransaction` checks. Only what this spec exercises is implemented.
 */
/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return -- jest.mock factories cannot close over imports */
jest.mock('effect', () =>
  require('../../../testing/effect-mock').createEffectMock(),
);
/* eslint-enable @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */

// The single-table primitives and the two outbox/ledger hand-offs are mocked:
// this spec tests processProviderEvent's branching, plus the real
// settleReconciledAttempt transaction orchestration on the late path.
const mockFindAttempt = jest.fn<unknown, unknown[]>();
const mockCheckPayment = jest.fn<unknown, unknown[]>();
const mockSettleProviderEvent = jest.fn<unknown, unknown[]>();
const mockUpdateAttempt = jest.fn<unknown, unknown[]>();
const mockUpsertDetail = jest.fn<unknown, unknown[]>();
const mockUpsertPayment = jest.fn<unknown, unknown[]>();
const mockRecordHistory = jest.fn<unknown, unknown[]>();
const mockPostLedger = jest.fn<unknown, unknown[]>();
const mockEnqueueSettled = jest.fn<unknown, unknown[]>();

jest.mock('../attempt/find-payment-attempt.use-case', () => ({
  findPaymentAttempt: (id: string) => mockFindAttempt(id),
}));
jest.mock('../transaction/check-payment.use-case', () => ({
  checkPayment: (id: string) => mockCheckPayment(id),
}));
jest.mock('../provider-event/settle-payment-provider-event.use-case', () => ({
  settlePaymentProviderEvent: (input: unknown) =>
    mockSettleProviderEvent(input),
}));
jest.mock('../attempt/update-payment-attempt.use-case', () => ({
  updatePaymentAttempt: (input: unknown) => mockUpdateAttempt(input),
}));
jest.mock('../transaction/upsert-payment-transaction-detail.use-case', () => ({
  upsertPaymentTransactionDetail: (input: unknown) => mockUpsertDetail(input),
}));
jest.mock('../transaction/upsert-payment.use-case', () => ({
  upsertPayment: (input: unknown) => mockUpsertPayment(input),
}));
jest.mock('../transaction/record-payment-status-history.use-case', () => ({
  recordPaymentStatusHistory: (input: unknown) => mockRecordHistory(input),
}));
jest.mock('../../ledgers/post-payment-settlement-ledger.use-case', () => ({
  postPaymentSettlementLedger: (transaction: unknown, occurredAt: unknown) =>
    mockPostLedger(transaction, occurredAt),
}));
jest.mock('./enqueue-payment-settled-event.use-case', () => ({
  enqueuePaymentSettledEvent: (
    outbox: unknown,
    transaction: unknown,
    ledger: unknown,
  ) => mockEnqueueSettled(outbox, transaction, ledger),
}));

const EVENT_ID = 'event-1';
const ATTEMPT_ID = 'attempt-1';
const TRANSACTION_ID = 'transaction-1';

type ProviderOverrides = {
  name?: 'aba_payway' | 'bakong';
  trustsVerifiedWebhook?: boolean;
  status?: 'succeeded' | 'failed' | 'unknown';
  reconcile?: (reference: string) => Promise<{
    status: string;
    rawResponse: unknown;
  }>;
};

/** An ABA-like provider: HMAC-verified webhook, no poll in this path. */
function provider(overrides: ProviderOverrides = {}) {
  const status = overrides.status ?? 'succeeded';
  return {
    name: overrides.name ?? 'aba_payway',
    displayName: 'ABA PayWay',
    trustsVerifiedWebhook: overrides.trustsVerifiedWebhook ?? true,
    isConfigured: () => true,
    reconcile: overrides.reconcile,
    parseWebhookEvent: () => ({
      providerEventId: `${EVENT_ID}:${status}`,
      eventType: 'payment.notify',
      providerAttemptId: 'tran-1',
      status,
      payload: {},
    }),
    redact: (payload: unknown) => payload,
  };
}

function build(overrides: ProviderOverrides = {}) {
  const event = {
    id: EVENT_ID,
    status: 'received',
    provider: overrides.name ?? 'aba_payway',
    paymentAttemptId: ATTEMPT_ID,
    // The stored, signature-verified ABA payload (status '0' = paid).
    payload: { tran_id: 'tran-1', status: '0' },
  };
  const attempt = {
    id: ATTEMPT_ID,
    paymentTransactionId: TRANSACTION_ID,
    provider: overrides.name ?? 'aba_payway',
    providerAttemptId: 'tran-1',
    status: 'failed' as 'pending' | 'succeeded' | 'failed',
    failureCode: 'EXPIRED' as string | null,
  };
  const transaction = {
    id: TRANSACTION_ID,
    version: 1,
    type: 'payment',
    status: 'pending',
    currency: 'USD',
    amount: '10.50',
    reference: 'ref-1',
    orderId: null,
    customerId: 'customer-1',
    expiresAt: new Date(Date.now() - 60_000),
  };
  const ledger = { id: 'ledger-1', occurredAt: new Date() };

  const db = {
    select: jest.fn(() => ({
      from: () => ({ where: () => Promise.resolve([event]) }),
    })),
    // `runInTransaction` opens this; the transaction handle itself is only
    // handed to the (mocked) single-table writes, so an empty object is enough.
    transaction: jest.fn((work: (tx: unknown) => Promise<unknown>) =>
      work({ tx: true }),
    ),
  };
  const registry = {
    resolve: jest.fn((name: string) => {
      const resolved = provider(overrides);
      return name === resolved.name ? resolved : undefined;
    }),
  };
  const outbox = { enqueue: jest.fn(), wakeupAfterCommit: jest.fn() };

  mockFindAttempt.mockImplementation(() => Effect.succeed(attempt));
  mockCheckPayment.mockImplementation(() => Effect.succeed(transaction));
  mockSettleProviderEvent.mockImplementation(() => Effect.succeed({}));
  mockUpdateAttempt.mockImplementation(() => Effect.succeed({}));
  mockUpsertDetail.mockImplementation(() => Effect.succeed({}));
  mockUpsertPayment.mockImplementation(() => Effect.succeed({}));
  mockRecordHistory.mockImplementation(() => Effect.succeed({}));
  mockPostLedger.mockImplementation(() => Effect.succeed(ledger));
  mockEnqueueSettled.mockImplementation(() => Effect.succeed(undefined));

  const run = async (): Promise<string> => {
    return (await Effect.runPromise(
      Effect.provide(
        processProviderEvent(
          outbox as never,
          { paymentProviderEventId: EVENT_ID } as never,
        ),
        Layer.mergeAll(
          DbClientTag.layer(db as never),
          PaymentGatewayRegistryTag.layer(registry as never),
        ),
      ),
    )) as string;
  };

  return { attempt, transaction, run };
}

describe('processProviderEvent — a late payment', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('settles an attempt we failed EXPIRED when ABA’s verified callback says paid', async () => {
    const { attempt, run } = build();

    await expect(run()).resolves.toBe('succeeded');

    // The attempt is moved out of `failed`, its timeout failure cleared, and
    // the transaction settles exactly once through the reconciled path.
    expect(mockUpdateAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        id: attempt.id,
        status: 'succeeded',
        clearFailure: true,
      }),
    );
    expect(mockUpsertPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        id: TRANSACTION_ID,
        expectedVersion: 1,
        status: 'succeeded',
      }),
    );
    expect(mockRecordHistory).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'late_payment' }),
    );
    expect(mockPostLedger).toHaveBeenCalledTimes(1);
    expect(mockEnqueueSettled).toHaveBeenCalledTimes(1);
    expect(mockSettleProviderEvent).toHaveBeenCalledWith({
      id: EVENT_ID,
      status: 'processed',
    });
  });

  it('is a no-op when the same late delivery arrives again', async () => {
    const { attempt, run } = build();

    await expect(run()).resolves.toBe('succeeded');
    mockPostLedger.mockClear();
    mockEnqueueSettled.mockClear();
    mockUpsertPayment.mockClear();

    // The first delivery has settled the attempt; ABA retrying the callback is
    // a duplicate, not a second settlement.
    attempt.status = 'succeeded';
    attempt.failureCode = null;

    await expect(run()).resolves.toBe('ignored_already_settled');
    expect(mockUpsertPayment).not.toHaveBeenCalled();
    expect(mockPostLedger).not.toHaveBeenCalled();
    expect(mockEnqueueSettled).not.toHaveBeenCalled();
    expect(mockSettleProviderEvent).toHaveBeenLastCalledWith({
      id: EVENT_ID,
      status: 'ignored',
    });
  });

  it('keeps a failed attempt failed when the callback itself reports failure', async () => {
    const { attempt, run } = build({ status: 'failed' });

    await expect(run()).resolves.toBe('ignored_already_settled');

    expect(attempt.status).toBe('failed');
    expect(mockUpsertPayment).not.toHaveBeenCalled();
    expect(mockPostLedger).not.toHaveBeenCalled();
    expect(mockSettleProviderEvent).toHaveBeenCalledWith({
      id: EVENT_ID,
      status: 'ignored',
    });
  });

  it.each([
    'CHARGE_GATEWAY_ERROR', // no QR ever existed — nothing a payer could pay
    'PROVIDER_NOT_REGISTERED',
    'GATEWAY_NOT_CONFIGURED',
  ])(
    'refuses to resurrect a genuinely failed attempt (%s)',
    async (failureCode) => {
      const { attempt, run } = build();
      attempt.failureCode = failureCode;

      await expect(run()).resolves.toBe('ignored_already_settled');

      // A verified callback claiming success is not evidence against a
      // failure the provider itself reported.
      expect(attempt.status).toBe('failed');
      expect(mockUpdateAttempt).not.toHaveBeenCalled();
      expect(mockUpsertPayment).not.toHaveBeenCalled();
      expect(mockRecordHistory).not.toHaveBeenCalled();
      expect(mockPostLedger).not.toHaveBeenCalled();
      expect(mockEnqueueSettled).not.toHaveBeenCalled();
      expect(mockSettleProviderEvent).toHaveBeenCalledWith({
        id: EVENT_ID,
        status: 'ignored',
      });
    },
  );

  it.each(RECOVERABLE_FAILURE_CODES)(
    'settles a late success after a recoverable failure (%s), matching the reconcile policy',
    async (failureCode) => {
      const { attempt, run } = build();
      attempt.failureCode = failureCode;

      await expect(run()).resolves.toBe('succeeded');

      expect(mockRecordHistory).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'late_payment' }),
      );
      expect(mockPostLedger).toHaveBeenCalledTimes(1);
    },
  );

  it('leaves an already-succeeded transaction untouched, even past a recoverable failure', async () => {
    const { transaction, run } = build();
    transaction.status = 'succeeded';

    await expect(run()).resolves.toBe('ignored_already_settled');

    // No second settlement: `completed_at` and the history trail are final
    // once the transaction reached `succeeded`.
    expect(mockUpdateAttempt).not.toHaveBeenCalled();
    expect(mockUpsertPayment).not.toHaveBeenCalled();
    expect(mockRecordHistory).not.toHaveBeenCalled();
    expect(mockPostLedger).not.toHaveBeenCalled();
    expect(mockEnqueueSettled).not.toHaveBeenCalled();
    expect(mockSettleProviderEvent).toHaveBeenCalledWith({
      id: EVENT_ID,
      status: 'ignored',
    });
  });

  it('does not resurrect a failed attempt from an unverified webhook of another provider', async () => {
    // No reconcile() and no signature trust: the webhook alone is not proof.
    const { run } = build({
      name: 'bakong',
      trustsVerifiedWebhook: false,
      reconcile: undefined,
    });

    await expect(run()).resolves.toBe('ignored_already_settled');
    expect(mockPostLedger).not.toHaveBeenCalled();
    expect(mockEnqueueSettled).not.toHaveBeenCalled();
  });

  it('believes the reconciled answer over the webhook’s own status', async () => {
    // The webhook claims failure, but check-transaction says the money landed.
    const { run } = build({
      name: 'bakong',
      trustsVerifiedWebhook: false,
      status: 'failed',
      reconcile: () =>
        Promise.resolve({ status: 'succeeded', rawResponse: { paid: true } }),
    });

    await expect(run()).resolves.toBe('succeeded');
    expect(mockUpsertPayment).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'succeeded' }),
    );
    expect(mockRecordHistory).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'late_payment' }),
    );
    expect(mockPostLedger).toHaveBeenCalledTimes(1);
  });
});

describe('processProviderEvent — the normal path is unchanged', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('settles a pending attempt through the provider-event transaction', async () => {
    const { attempt, run } = build();
    attempt.status = 'pending';

    await expect(run()).resolves.toBe('succeeded');

    expect(mockUpsertPayment).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'succeeded' }),
    );
    expect(mockRecordHistory).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'payment_provider_event' }),
    );
    expect(mockPostLedger).toHaveBeenCalledTimes(1);
    expect(mockEnqueueSettled).toHaveBeenCalledTimes(1);
    expect(mockSettleProviderEvent).toHaveBeenCalledWith({
      id: EVENT_ID,
      status: 'processed',
    });
  });
});
