import {
  ConflictException,
  Controller,
  Headers,
  HttpCode,
  Logger,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator';
import { SECRET_HEADER, secretMatches } from '../common/internal-secret';
import { OutboxRetention } from '../outbox/outbox-retention.service';
import { AccountPurgeService } from '../users/account-purge.service';

export interface InternalJobsSummary {
  outboxPurged: number;
  accountsPurged: number;
}

/**
 * The most one authenticated request may remove. The timer path passes no
 * limit (a sweep is housekeeping, not a request); this route passes this so a
 * single HTTP call cannot turn into an unbounded delete. Whatever is left is
 * still due on the next tick — the predicate is unchanged.
 */
export const MAX_ACCOUNTS_PER_REQUEST = 1000;

/**
 * One authenticated tick of the housekeeping that otherwise runs on an
 * in-process timer: outbox retention and the account purge.
 *
 * This is the "authenticated cron" half of the deployment model. A host that
 * scales to zero never keeps a warm instance long enough for a 6-hourly or
 * hourly `setInterval` to fire, so an external pinger calls this instead. The
 * worker role still runs both on their own schedule; calling this from a cron
 * is harmless because both sweeps are idempotent predicates (`deleted_at`
 * older than the window, `published` rows older than N days).
 *
 * Bounded and honest: one call removes at most `MAX_ACCOUNTS_PER_REQUEST`
 * accounts, and a call that overlaps a sweep already running answers 409
 * instead of a 200 that claims work it did not do.
 *
 * Payment reconciliation is deliberately not here: it has its own route
 * (`POST /internal/payments/reconcile`) and its own credential.
 *
 * Fail-closed: no configured `INTERNAL_JOBS_SECRET` means 503, never "run with
 * no auth". The payment-reconcile secret is not accepted here — each internal
 * route has its own value so a captured header cannot be replayed across them.
 * Route: POST /api/v1/internal/jobs/run
 */
@ApiTags('internal')
@Controller('internal/jobs')
export class InternalJobsController {
  private readonly logger = new Logger(InternalJobsController.name);

  constructor(
    private readonly retention: OutboxRetention,
    private readonly purge: AccountPurgeService,
    private readonly config: ConfigService,
  ) {}

  @Post('run')
  @Public()
  @SkipThrottle()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Run one pass of the housekeeping sweeps (requires the x-internal-secret header)',
  })
  async run(
    @Headers(SECRET_HEADER) received?: string,
  ): Promise<InternalJobsSummary> {
    const expected = this.config.get<string>('internal.jobsSecret');
    if (!expected) {
      throw new ServiceUnavailableException({
        code: 'INTERNAL_JOBS_NOT_CONFIGURED',
        message: 'Internal maintenance jobs are not configured.',
      });
    }
    if (!received || !secretMatches(received, expected)) {
      // Never log either value, only that a call was rejected.
      this.logger.warn('Rejected an internal jobs call with a bad secret');
      throw new UnauthorizedException('Invalid internal secret');
    }

    const outbox = await this.retention.runOnce();
    if (outbox.status === 'already-running') {
      // Answering 200 with `outboxPurged: 0` would read as "swept, nothing
      // due" while another sweep is mid-flight. 409 says what actually
      // happened; the pinger's next tick does the work.
      throw new ConflictException({
        code: 'OUTBOX_SWEEP_IN_FLIGHT',
        message: 'An outbox retention sweep is already running; retry later.',
      });
    }

    // Throws on failure on purpose: a non-2xx is what tells the cron to retry,
    // and both sweeps are safe to run again.
    const accountsPurged = await this.purge.purgeDueAccounts(
      MAX_ACCOUNTS_PER_REQUEST,
    );

    this.logger.log(
      `Internal job run: purged ${outbox.purged} outbox row(s), ${accountsPurged} account(s)`,
    );
    return { outboxPurged: outbox.purged, accountsPurged };
  }
}
