import {
  ConflictException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  InternalJobsController,
  MAX_ACCOUNTS_PER_REQUEST,
} from './internal-jobs.controller';

// Only the class symbols are needed for DI; mocking them keeps this spec off
// the drizzle/Supabase graph.
jest.mock('../outbox/outbox-retention.service', () => ({
  OutboxRetention: class OutboxRetention {},
}));
jest.mock('../users/account-purge.service', () => ({
  AccountPurgeService: class AccountPurgeService {},
}));

// `@nestjs/throttler` is ESM-only under Jest; the decorator is inert here.
jest.mock('@nestjs/throttler', () => ({
  SkipThrottle: () => () => undefined,
}));

const JOBS_SECRET = 'jobs-16-char-secret';
const RECONCILE_SECRET = 'reconcile-16-char-secret';

function setup(values: Record<string, unknown>) {
  const retention = {
    runOnce: jest.fn().mockResolvedValue({ status: 'ran', purged: 7 }),
  };
  const purge = { purgeDueAccounts: jest.fn().mockResolvedValue(2) };
  const config = { get: jest.fn((key: string) => values[key]) };
  const controller = new InternalJobsController(
    retention as never,
    purge as never,
    config as never,
  );
  return { controller, retention, purge };
}

function configured(overrides: Record<string, unknown> = {}) {
  return setup({
    'internal.jobsSecret': JOBS_SECRET,
    'internal.secret': RECONCILE_SECRET,
    ...overrides,
  });
}

describe('InternalJobsController', () => {
  it('fails closed when the jobs secret is not configured', async () => {
    const { controller, retention, purge } = setup({
      'internal.secret': RECONCILE_SECRET,
    });

    await expect(controller.run(JOBS_SECRET)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(retention.runOnce).not.toHaveBeenCalled();
    expect(purge.purgeDueAccounts).not.toHaveBeenCalled();
  });

  it('rejects a missing, empty or wrong secret without running a sweep', async () => {
    const { controller, retention, purge } = configured();

    await expect(controller.run(undefined)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(controller.run('')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(controller.run('wrong-secret-value')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(retention.runOnce).not.toHaveBeenCalled();
    expect(purge.purgeDueAccounts).not.toHaveBeenCalled();
  });

  it('rejects the payment-reconcile secret — the routes no longer share one', async () => {
    const { controller, retention, purge } = configured();

    // The old shared value: valid for /internal/payments/reconcile, stale here.
    await expect(controller.run(RECONCILE_SECRET)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(retention.runOnce).not.toHaveBeenCalled();
    expect(purge.purgeDueAccounts).not.toHaveBeenCalled();
  });

  it('runs both sweeps once and returns what they removed', async () => {
    const { controller, retention, purge } = configured();

    await expect(controller.run(JOBS_SECRET)).resolves.toEqual({
      outboxPurged: 7,
      accountsPurged: 2,
    });
    expect(retention.runOnce).toHaveBeenCalledTimes(1);
    expect(purge.purgeDueAccounts).toHaveBeenCalledTimes(1);
  });

  it('caps what a single manual run may purge', async () => {
    const { controller, purge } = configured();

    await controller.run(JOBS_SECRET);

    expect(purge.purgeDueAccounts).toHaveBeenCalledWith(
      MAX_ACCOUNTS_PER_REQUEST,
    );
    expect(MAX_ACCOUNTS_PER_REQUEST).toBeGreaterThan(0);
  });

  it('answers 409 when an outbox sweep is already running', async () => {
    const { controller, retention, purge } = configured();
    retention.runOnce.mockResolvedValueOnce({ status: 'already-running' });

    await expect(controller.run(JOBS_SECRET)).rejects.toBeInstanceOf(
      ConflictException,
    );
    // Nothing was swept, so nothing may be reported as swept.
    expect(purge.purgeDueAccounts).not.toHaveBeenCalled();
  });

  it('runs even when the in-process timers are disabled', async () => {
    // The api role turns the timers off (APP_ROLE=api); the cron route is
    // exactly what should still work there. The controller must not consult
    // the timer flags.
    const { controller, retention, purge } = configured({
      'outbox.workerEnabled': false,
      'accounts.purgeEnabled': false,
    });

    await expect(controller.run(JOBS_SECRET)).resolves.toEqual({
      outboxPurged: 7,
      accountsPurged: 2,
    });
    expect(retention.runOnce).toHaveBeenCalledTimes(1);
    expect(purge.purgeDueAccounts).toHaveBeenCalledTimes(1);
  });

  it('surfaces a failed purge as a rejected call, so the cron retries', async () => {
    const { controller, purge } = configured();
    purge.purgeDueAccounts.mockRejectedValueOnce(new Error('db down'));

    await expect(controller.run(JOBS_SECRET)).rejects.toThrow('db down');
  });
});
