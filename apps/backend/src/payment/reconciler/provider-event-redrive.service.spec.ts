import { Logger } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { PAYMENT_PROVIDER_EVENT_OUTBOX_EVENT_TYPE } from '../outbox/payment-outbox-events';
import {
  MAX_PROVIDER_EVENT_REDRIVES,
  PROVIDER_EVENT_REDRIVE_BATCH,
  PROVIDER_EVENT_REDRIVE_INTERVAL_MS,
  PROVIDER_EVENT_RETENTION_DAYS,
  STALE_PROVIDER_EVENT_MS,
  ProviderEventRedrive,
} from './provider-event-redrive.service';

const MINUTE = 60_000;
const NOW = 1_800_000_000_000;

/** Drizzle chain that resolves `rows` at `.limit()`. */
function selectChain(rows: unknown[], sink?: { where: unknown[] }) {
  const self: Record<string, unknown> = {};
  self.from = jest.fn(() => self);
  self.where = jest.fn((condition: unknown) => {
    sink?.where.push(condition);
    return self;
  });
  self.orderBy = jest.fn(() => self);
  self.limit = jest.fn(() => Promise.resolve(rows));
  return self;
}

function deleteChain(rows: unknown[]) {
  const returning = jest.fn().mockResolvedValue(rows);
  const where = jest.fn(() => ({ returning }));
  return { where, returning };
}

function updateChain(
  ids: string[],
  sink?: { set: unknown[]; where: unknown[] },
) {
  const self: Record<string, unknown> = {};
  self.set = jest.fn((values: unknown) => {
    sink?.set.push(values);
    return self;
  });
  self.where = jest.fn((condition: unknown) => {
    sink?.where.push(condition);
    return self;
  });
  self.returning = jest.fn().mockResolvedValue(ids.map((id) => ({ id })));
  return self;
}

interface StaleEvent {
  id: string;
  receivedAt: Date;
}

interface PriorRedrive {
  eventId: string;
  status: string;
  dedupeKey: string;
  createdAt: Date;
}

/** `payment-event-redrive:<eventId>:<attempt>`, the shape the service writes. */
const redriveKey = (eventId: string, attempt: number) =>
  `payment-event-redrive:${eventId}:${attempt}`;

/** A stale `received` row; the default age is well past the stale window. */
const stuck = (id: string, ageMs = 10 * MINUTE): StaleEvent => ({
  id,
  receivedAt: new Date(NOW - ageMs),
});

/** A spent re-drive budget: attempt three, old enough for its job to have run. */
const spent = (
  eventId: string,
  ageMs = STALE_PROVIDER_EVENT_MS + MINUTE,
): PriorRedrive => ({
  eventId,
  status: 'published',
  dedupeKey: redriveKey(eventId, MAX_PROVIDER_EVENT_REDRIVES),
  createdAt: new Date(NOW - ageMs),
});

function build(
  opts: {
    deleteBatches?: unknown[][];
    /** Ids each `update ... returning()` reports, in call order. */
    markedBatches?: string[][];
  } = {},
) {
  const deleteBatches = [...(opts.deleteBatches ?? [[]])];
  const markedBatches = [...(opts.markedBatches ?? [])];
  const db = {
    select: jest.fn(),
    delete: jest.fn(() => deleteChain(deleteBatches.shift() ?? [])),
    update: jest.fn(() => updateChain(markedBatches.shift() ?? [])),
  };
  const outbox = {
    enqueue: jest
      .fn()
      .mockImplementation((_executor: unknown, event: unknown) =>
        Promise.resolve({ id: 'outbox-1', ...(event as object) }),
      ),
    wakeupAfterCommit: jest.fn(),
  };
  const redrive = new ProviderEventRedrive(db as never, outbox as never);

  /** Queues one page's two selects (the second only when the page is non-empty). */
  function respond(
    stale: StaleEvent[],
    prior: PriorRedrive[] = [],
    staleSink?: { where: unknown[] },
  ) {
    db.select.mockReturnValueOnce(selectChain(stale, staleSink));
    if (stale.length > 0) db.select.mockReturnValueOnce(selectChain(prior));
  }

  /** Queues the pages one sweep walks, in order. */
  function respondPages(
    pages: { stale: StaleEvent[]; prior?: PriorRedrive[] }[],
    sinks: ({ where: unknown[] } | undefined)[] = [],
  ) {
    for (const [index, page] of pages.entries()) {
      respond(page.stale, page.prior ?? [], sinks[index]);
    }
  }

  return { redrive, db, outbox, respond, respondPages, deleteBatches };
}

describe('ProviderEventRedrive stale-event re-drive', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('re-enqueues a stale received event through the durable outbox path', async () => {
    const { redrive, outbox, respond } = build();
    respond([stuck('e1')]);

    const result = await redrive.sweep(NOW);

    expect(result).toMatchObject({ redriven: 1, exhausted: 0 });
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: PAYMENT_PROVIDER_EVENT_OUTBOX_EVENT_TYPE,
        aggregateType: 'payment_provider_event',
        aggregateId: 'e1',
        payload: { paymentProviderEventId: 'e1', redriveAttempt: 1 },
        dedupeKey: redriveKey('e1', 1),
      }),
    );
    expect(outbox.wakeupAfterCommit).toHaveBeenCalledTimes(1);
  });

  it('looks only at received rows older than the five-minute job budget', async () => {
    const { redrive, db } = build();
    const staleSink = { where: [] as unknown[] };
    db.select.mockReturnValueOnce(selectChain([], staleSink));

    await redrive.sweep(NOW);

    const rendered = new PgDialect().sqlToQuery(staleSink.where[0] as SQL);
    expect(rendered.sql).toContain('"received_at" <');
    expect(rendered.sql).toContain('"status" =');
    // `and()` inlines equality first, so find the timestamp among the params
    // rather than assuming its position.
    const instants = rendered.params
      .map((param) => {
        if (param instanceof Date) return param.getTime();
        if (typeof param === 'number') return param;
        return Date.parse(String(param));
      })
      .filter((value) => Number.isFinite(value));
    expect(instants).toContain(NOW - STALE_PROVIDER_EVENT_MS);
  });

  it('does nothing for a recent event, because the query never selects it', async () => {
    const { redrive, db, outbox, respond } = build();
    respond([]);

    const result = await redrive.sweep(NOW);

    expect(result).toMatchObject({ redriven: 0, exhausted: 0 });
    expect(db.select).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).not.toHaveBeenCalled();
    expect(outbox.wakeupAfterCommit).not.toHaveBeenCalled();
  });

  it('runs the re-drive sweep at most once per five-minute interval', async () => {
    const { redrive, db, outbox, respond } = build();
    respond([stuck('e1')]);
    await redrive.sweep(NOW);

    // Inside the minute: neither the stale read nor an enqueue may happen.
    const second = await redrive.sweep(
      NOW + PROVIDER_EVENT_REDRIVE_INTERVAL_MS - 1,
    );

    expect(second).toMatchObject({ redriven: 0, exhausted: 0 });
    expect(db.select).toHaveBeenCalledTimes(2); // one sweep's stale + prior reads
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);

    respond([stuck('e2')]);
    const third = await redrive.sweep(NOW + PROVIDER_EVENT_REDRIVE_INTERVAL_MS);

    expect(third).toMatchObject({ redriven: 1 });
    expect(outbox.enqueue).toHaveBeenCalledTimes(2);
  });

  it('advances the attempt number from the previous re-drive row', async () => {
    const { redrive, outbox, respond } = build();
    respond(
      [stuck('e1')],
      [
        {
          eventId: 'e1',
          status: 'published',
          dedupeKey: redriveKey('e1', 1),
          createdAt: new Date(NOW - MINUTE),
        },
      ],
    );

    await redrive.sweep(NOW);

    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        payload: { paymentProviderEventId: 'e1', redriveAttempt: 2 },
        dedupeKey: redriveKey('e1', 2),
      }),
    );
  });

  it('waits for a re-drive row that is still queued instead of adding another', async () => {
    const { redrive, outbox, respond } = build();
    respond(
      [stuck('e1')],
      [
        {
          eventId: 'e1',
          status: 'pending',
          dedupeKey: redriveKey('e1', 1),
          createdAt: new Date(NOW - MINUTE),
        },
      ],
    );

    const result = await redrive.sweep(NOW);

    expect(result).toMatchObject({ redriven: 0, exhausted: 0 });
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('marks an event exhausted once its last re-drive is past the stale window', async () => {
    const error = jest.spyOn(Logger.prototype, 'error');
    const { redrive, db, outbox, respond } = build();
    const spentRows = [spent('e1')];
    const updateSink = { set: [] as unknown[], where: [] as unknown[] };
    db.update.mockReturnValueOnce(updateChain(['e1'], updateSink));

    respond([stuck('e1')], spentRows);
    expect(await redrive.sweep(NOW)).toMatchObject({
      redriven: 0,
      exhausted: 1,
    });

    const [markedValues] = updateSink.set as [
      { status: string; processedAt: Date },
    ];
    expect(markedValues.status).toBe('exhausted');
    expect(markedValues.processedAt).toBeInstanceOf(Date);
    const rendered = new PgDialect().sqlToQuery(updateSink.where[0] as SQL);
    expect(rendered.sql).toContain('"status" =');
    expect(rendered.params).toContain('received');
    expect(rendered.params).toContain('e1');
    expect(outbox.enqueue).not.toHaveBeenCalled();
    expect(
      error.mock.calls.filter((call) => String(call[0]).includes('e1')),
    ).toHaveLength(1);

    // The mark is terminal, so the operator log is not repeated.
    db.update.mockReturnValueOnce(updateChain(['e1']));
    respond([stuck('e1')], spentRows);
    expect(
      await redrive.sweep(NOW + PROVIDER_EVENT_REDRIVE_INTERVAL_MS),
    ).toMatchObject({ exhausted: 1 });
    expect(
      error.mock.calls.filter((call) => String(call[0]).includes('e1')),
    ).toHaveLength(1);
  });

  it('leaves a spent event received while its last re-drive job may still be queued', async () => {
    const { redrive, db, outbox, respond } = build();
    respond([stuck('e1')], [spent('e1', MINUTE)]);

    const result = await redrive.sweep(NOW);

    expect(result).toMatchObject({ redriven: 0, exhausted: 0 });
    expect(db.update).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('reaches a fresh event in the same sweep past a full page of burnt rows', async () => {
    const burnt = Array.from({ length: PROVIDER_EVENT_REDRIVE_BATCH }, (_, i) =>
      stuck(`burnt-${i}`),
    );
    const fresh = stuck('fresh', 9 * MINUTE);
    const secondPageSink = { where: [] as unknown[] };
    const { redrive, db, outbox, respondPages } = build({
      markedBatches: [burnt.map((row) => row.id)],
    });

    respondPages(
      [
        { stale: burnt, prior: burnt.map((row) => spent(row.id)) },
        { stale: [fresh] },
      ],
      [undefined, secondPageSink],
    );

    const result = await redrive.sweep(NOW);

    // The whole burnt page was marked, not merely logged...
    expect(result).toMatchObject({
      exhausted: PROVIDER_EVENT_REDRIVE_BATCH,
      redriven: 1,
    });
    expect(db.update).toHaveBeenCalledTimes(1);
    // ...and the same run moved on to the event behind it.
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        aggregateId: 'fresh',
        payload: { paymentProviderEventId: 'fresh', redriveAttempt: 1 },
      }),
    );

    // The second page is a keyset continuation, so the first page cannot be
    // read twice inside one sweep.
    const continued = new PgDialect().sqlToQuery(
      secondPageSink.where[0] as SQL,
    );
    expect(continued.sql).toContain('"received_at" >');
    expect(continued.sql).toContain('"id" >');
  });

  it('walks past a full page whose re-drives are still queued', async () => {
    const queued = Array.from(
      { length: PROVIDER_EVENT_REDRIVE_BATCH },
      (_, i) => stuck(`queued-${i}`),
    );
    const { redrive, db, outbox, respondPages } = build();

    respondPages([
      {
        stale: queued,
        prior: queued.map((row) => ({
          eventId: row.id,
          status: 'pending',
          dedupeKey: redriveKey(row.id, 2),
          createdAt: new Date(NOW - MINUTE),
        })),
      },
      { stale: [stuck('fresh', 9 * MINUTE)] },
    ]);

    const result = await redrive.sweep(NOW);

    expect(result).toMatchObject({ redriven: 1, exhausted: 0 });
    expect(db.update).not.toHaveBeenCalled();
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ aggregateId: 'fresh' }),
    );
  });

  it('stops after a bounded number of pages so one sweep cannot run forever', async () => {
    const { redrive, db, outbox, respondPages } = build();
    respondPages(
      Array.from({ length: 10 }, (_, page) => ({
        stale: Array.from({ length: PROVIDER_EVENT_REDRIVE_BATCH }, (_, i) =>
          stuck(`p${page}-${i}`),
        ),
        prior: [],
      })),
    );

    const result = await redrive.sweep(NOW);

    expect(result).toMatchObject({
      redriven: 10 * PROVIDER_EVENT_REDRIVE_BATCH,
    });
    expect(db.select).toHaveBeenCalledTimes(20); // ten pages x (stale + prior)
    expect(outbox.enqueue).toHaveBeenCalledTimes(
      10 * PROVIDER_EVENT_REDRIVE_BATCH,
    );
  });
});

describe('ProviderEventRedrive retention', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('deletes rows older than the 30-day dedupe window', async () => {
    const { redrive, db, respond } = build({
      deleteBatches: [[{ id: 'old-1' }]],
    });
    respond([]);

    const result = await redrive.sweep(NOW);

    expect(result.purged).toBe(1);
    const deleteQuery = db.delete.mock.results[0].value as {
      where: jest.Mock;
    };
    const deleteWhere = (
      deleteQuery.where.mock.calls as unknown[][]
    )[0]?.[0] as SQL;
    const rendered = new PgDialect().sqlToQuery(deleteWhere);
    expect(rendered.sql).toContain('"received_at" <');
    expect(rendered.sql).toContain('make_interval(days =>');
    expect(rendered.sql).toContain('for update skip locked');
    // Only `received` is preserved; an `exhausted` row is terminal and
    // therefore deletable under the same rule.
    expect(rendered.sql).toContain(`"status" <> 'received'`);
    expect(rendered.params).toContain(PROVIDER_EVENT_RETENTION_DAYS);
  });

  it('batches until a short delete, so a first backlog cannot run forever', async () => {
    const { redrive, db, respond } = build({
      deleteBatches: [new Array(500).fill({ id: 'x' }), [{ id: 'y' }]],
    });
    respond([]);

    const result = await redrive.sweep(NOW);

    expect(result.purged).toBe(501);
    expect(db.delete).toHaveBeenCalledTimes(2);
  });

  it('runs retention hourly, not on every re-drive cadence', async () => {
    const { redrive, db, respond } = build();

    respond([]);
    await redrive.sweep(NOW);
    expect(db.delete).toHaveBeenCalledTimes(1);

    respond([]);
    await redrive.sweep(NOW + PROVIDER_EVENT_REDRIVE_INTERVAL_MS);
    expect(db.delete).toHaveBeenCalledTimes(1);

    respond([]);
    await redrive.sweep(NOW + 60 * MINUTE);
    expect(db.delete).toHaveBeenCalledTimes(2);
  });

  it('keeps re-driving when the retention delete fails', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { redrive, db, outbox, respond } = build();
    db.delete.mockReturnValueOnce({
      where: jest.fn(() => ({
        returning: jest.fn().mockRejectedValue(new Error('db down')),
      })),
    });
    respond([stuck('e1')]);

    const result = await redrive.sweep(NOW);

    expect(result).toMatchObject({ purged: 0, redriven: 1 });
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
  });
});
