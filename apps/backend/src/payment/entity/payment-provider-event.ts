import {
  index,
  jsonb,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { paymentAttempts } from './payment-attempt';
import { paymentSchema } from './payment.pg-schema';

/**
 * `received` is the only non-terminal state: a row sits there until
 * `processProviderEvent` settles it or the re-drive sweep spends its budget
 * and marks it `exhausted`. That mark matters twice — the sweep only reads
 * `received` rows, so a burnt row stops being re-read, and retention deletes
 * every non-`received` row after the dedupe window.
 */
export const paymentProviderEventStatusEnum = paymentSchema.enum(
  'payment_provider_event_status',
  ['received', 'processed', 'ignored', 'failed', 'exhausted'],
);

/**
 * Inbound webhook intake — the provider's inbox, deduped on
 * (provider, providerEventId). This is the mirror image of outbox_events
 * (src/db/schema/outbox.schema.ts), which is for events *we* publish
 * outward; this table is for events a gateway pushes *in*. `paymentAttemptId`
 * is nullable and SET NULL on delete: an event can arrive before it's been
 * correlated to an attempt, and the raw payload must survive either way.
 */
export const paymentProviderEvents = paymentSchema.table(
  'payment_provider_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    paymentAttemptId: uuid('payment_attempt_id').references(
      () => paymentAttempts.id,
      { onDelete: 'set null' },
    ),
    provider: text('provider').notNull(),
    providerEventId: text('provider_event_id').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull(),
    status: paymentProviderEventStatusEnum('status')
      .default('received')
      .notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('payment_provider_events_provider_event_uq').on(
      t.provider,
      t.providerEventId,
    ),
    index('payment_provider_events_attempt_idx').on(t.paymentAttemptId),
    index('payment_provider_events_status_idx').on(t.status, t.receivedAt),
  ],
);

export type PaymentProviderEventRow = typeof paymentProviderEvents.$inferSelect;
export type NewPaymentProviderEvent = typeof paymentProviderEvents.$inferInsert;
