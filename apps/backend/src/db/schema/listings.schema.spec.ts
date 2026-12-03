import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PgDialect, getTableConfig } from 'drizzle-orm/pg-core';
import { listings } from './listings.schema';

/**
 * The expiry sweep pages through `listings` ordered by (expires_at, id).
 * These assertions pin the index that serves that order and the migration
 * shape that installs it without taking a write lock on the table.
 */
const MIGRATIONS = join(__dirname, '../../../drizzle/migrations');
const NEW_INDEX = 'listings_status_expires_at_id_idx';
const OLD_INDEX = 'listings_status_expires_at_idx';

type JournalEntry = { idx: number; when: number; tag: string };
const journal = JSON.parse(
  readFileSync(join(MIGRATIONS, 'meta/_journal.json'), 'utf8'),
) as { entries: JournalEntry[] };
const sqlFor = (tag: string) =>
  readFileSync(join(MIGRATIONS, `${tag}.sql`), 'utf8');
const installers = journal.entries.filter((entry) =>
  sqlFor(entry.tag).includes(`"${NEW_INDEX}"`),
);
const withoutComments = (sql: string) =>
  sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .trim();

describe(`${NEW_INDEX} contract`, () => {
  it('is declared concurrently on (status, expires_at, id)', () => {
    const index = getTableConfig(listings).indexes.find(
      (candidate) => candidate.config.name === NEW_INDEX,
    );
    if (!index) throw new Error(`${NEW_INDEX} is not declared in the schema`);
    expect(
      index.config.columns.map((column) =>
        'name' in column ? column.name : null,
      ),
    ).toEqual(['status', 'expires_at', 'id']);
    expect(index.config.concurrently).toBe(true);
    const where = index.config.where;
    if (!where) throw new Error(`${NEW_INDEX} must stay partial`);
    expect(new PgDialect().sqlToQuery(where).sql).toContain(
      '"expires_at" is not null',
    );
  });

  it('expands, then contracts, outside a transaction block', () => {
    expect(installers.length).toBeGreaterThan(0);
    for (const entry of installers) {
      const sql = sqlFor(entry.tag);
      const create = sql.indexOf(
        `CREATE INDEX CONCURRENTLY IF NOT EXISTS "${NEW_INDEX}"`,
      );
      const drop = sql.indexOf(
        `DROP INDEX CONCURRENTLY IF EXISTS "${OLD_INDEX}"`,
      );
      expect(create).toBeGreaterThanOrEqual(0);
      expect(drop).toBeGreaterThan(create);
      expect(sql).not.toMatch(
        new RegExp(
          `CREATE (?:UNIQUE )?INDEX (?!CONCURRENTLY)[^;]*"${NEW_INDEX}"`,
        ),
      );
      expect(withoutComments(sql).startsWith('COMMIT;')).toBe(true);
      expect(withoutComments(sql).endsWith('BEGIN;')).toBe(true);
    }
  });

  it('keeps journal watermarks strictly increasing so a new file is not skipped', () => {
    for (let i = 1; i < journal.entries.length; i += 1) {
      expect(journal.entries[i].when).toBeGreaterThan(
        journal.entries[i - 1].when,
      );
    }
  });
});
