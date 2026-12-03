import {
  ConflictException,
  HttpException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { AuthService } from './auth.service';
import { LoginLockoutService } from './login-lockout.service';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { users, type UserRow } from '../db/schema/users.schema';
import { PgDialect } from 'drizzle-orm/pg-core';

jest.mock('bcrypt');

/** Fixed `iat` for a reset proof, so a test can place `tokensValidAfter` around it. */
const RESET_IAT_SECONDS = 1_700_000_000;

/** Render a Drizzle condition so a test can pin the SQL bound itself. */
const compileWhere = (where: unknown) =>
  new PgDialect().sqlToQuery(where as never);

function makeUser(overrides: Partial<UserRow> = {}): UserRow {
  return {
    id: 'user-uuid',
    username: 'testuser',
    passwordHash: '$2b$10$hashedpassword',
    primaryPhone: null,
    email: null,
    firstName: null,
    lastName: null,
    gender: null,
    dateOfBirth: null,
    yearOfBirth: null,
    company: null,
    coverPhotoUrl: null,
    profilePhotoUrl: null,
    provinceId: null,
    districtId: null,
    communeId: null,
    address: null,
    latitude: null,
    longitude: null,
    preferredLanguage: 'en',
    role: 'user',
    status: 'active',
    isBusiness: false,
    discoverableByGender: false,
    discoverableByDateOfBirth: false,
    discoverableByPhone: true,
    discoverableByEmail: true,
    discoverableByLocation: true,
    lastSeenAt: null,
    emailVerifiedAt: null,
    tokensValidAfter: null,
    phoneVerifiedAt: null,
    deletedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeDb() {
  return {
    select: jest.fn(),
    insert: jest.fn(),
    // Default no-op chain so a call this test doesn't care about (e.g.
    // `stampPhoneVerified`'s own UPDATE) never throws on an un-mocked
    // `.set()`/`.where()`; tests asserting a specific UPDATE still override
    // this with their own `mockImplementation`.
    update: jest.fn().mockImplementation(() => ({
      set: () => ({ where: () => Promise.resolve([]) }),
    })),
    delete: jest.fn(),
  };
}

function makeJwtService() {
  return {
    sign: jest.fn().mockReturnValue('signed-token'),
    verifyAsync: jest.fn(),
  };
}

function makeConfigService(values: Record<string, string> = {}) {
  return {
    get: jest.fn((key: string) => values[key] ?? null),
  };
}

function makeLoginDevices() {
  return {
    recordLogin: jest.fn().mockResolvedValue({
      isNewDevice: false,
      sessionId: null,
      refreshEpoch: 0,
    }),
    findSessionByDeviceId: jest.fn().mockResolvedValue(null),
    touchActiveSession: jest.fn().mockResolvedValue(true),
    rotateRefreshToken: jest
      .fn()
      .mockResolvedValue({ status: 'rotated', epoch: 1 }),
  };
}

function makeNotifications() {
  return { notify: jest.fn().mockResolvedValue(undefined) };
}

function makeOtpService() {
  return { verify: jest.fn() };
}

function makeOtpSender() {
  return {
    issueAndSend: jest.fn(),
    isConfigured: jest.fn().mockReturnValue(true),
    issueAndSendDetached: jest.fn().mockResolvedValue({
      result: { status: 'sent', retryAfterSeconds: 300 },
      delivery: Promise.resolve(),
    }),
  };
}

function makeSupabase(overrides: Record<string, jest.Mock> = {}) {
  return {
    getUser: jest.fn(),
    signInWithOAuth: jest.fn(),
    ...overrides,
  };
}

/**
 * In-memory stand-in for the handful of Redis commands `LoginLockoutService`
 * issues. Expiry is evaluated against `clock`, so a test can age a lock
 * without touching timers.
 */
class FakeLockoutRedis {
  private readonly entries = new Map<
    string,
    { value: number; expiresAt: number | null }
  >();
  clock = 1_700_000_000_000;

  advance(ms: number): void {
    this.clock += ms;
  }

  incr(key: string): Promise<number> {
    const entry = this.live(key);
    const value = (entry?.value ?? 0) + 1;
    this.entries.set(key, { value, expiresAt: entry?.expiresAt ?? null });
    return Promise.resolve(value);
  }

  expire(key: string, seconds: number): Promise<number> {
    const entry = this.live(key);
    if (!entry) return Promise.resolve(0);
    entry.expiresAt = this.clock + seconds * 1000;
    return Promise.resolve(1);
  }

  pttl(key: string): Promise<number> {
    const entry = this.live(key);
    if (!entry) return Promise.resolve(-2);
    return Promise.resolve(
      entry.expiresAt === null ? -1 : entry.expiresAt - this.clock,
    );
  }

  set(key: string, value: string, _mode: 'EX', seconds: number): Promise<'OK'> {
    this.entries.set(key, {
      value: Number(value),
      expiresAt: this.clock + seconds * 1000,
    });
    return Promise.resolve('OK');
  }

  del(...keys: string[]): Promise<number> {
    let removed = 0;
    for (const key of keys) {
      if (this.entries.delete(key)) removed++;
    }
    return Promise.resolve(removed);
  }

  private live(
    key: string,
  ): { value: number; expiresAt: number | null } | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= this.clock) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }
}

function makeLockout(redis = new FakeLockoutRedis()) {
  return new LoginLockoutService(
    redis as never,
    {
      get: () => 'test',
    } as never,
  );
}

/**
 * Stand-in for `SocialStateService`. Defaults to "this flow is live", so the
 * pre-existing callback tests keep exercising what they were written for; a
 * test that cares about the gate overrides `consume`.
 */
function makeSocialState(accept = true) {
  return {
    issue: jest.fn().mockResolvedValue('s'.repeat(32)),
    consume: jest.fn().mockResolvedValue(accept),
  };
}

function makeService(
  db: ReturnType<typeof makeDb>,
  jwtService: ReturnType<typeof makeJwtService>,
  configService: ReturnType<typeof makeConfigService>,
  loginDevices = makeLoginDevices(),
  supabaseService = makeSupabase(),
  notifications = makeNotifications(),
  loginLockout = makeLockout(),
  socialState = makeSocialState(),
) {
  return new AuthService(
    db as never,
    jwtService as never,
    configService as never,
    supabaseService as never,
    loginDevices as never,
    makeOtpService() as never,
    makeOtpSender() as never,
    notifications as never,
    loginLockout as never,
    socialState as never,
    makeSettings() as never,
  );
}

/** Runtime settings: the suspension refusal reads the support channels. */
function makeSettings() {
  return { supportContacts: jest.fn().mockResolvedValue({}) };
}

describe('AuthService', () => {
  describe('issueTokens', () => {
    it('signs JWT with only sub and role — no provider field', () => {
      const db = makeDb();
      const jwtService = makeJwtService();
      const configService = makeConfigService({
        'jwt.accessExpiresIn': '15m',
        'jwt.refreshExpiresIn': '30d',
        'jwt.refreshSecret': 'refresh-secret',
      });
      const service = makeService(db, jwtService, configService);

      const user = makeUser();
      (service as unknown as { issueTokens(u: UserRow): unknown }).issueTokens(
        user,
      );

      expect(jwtService.sign).toHaveBeenCalledTimes(2);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
      const firstCallPayload = jwtService.sign.mock.calls[0][0];
      expect(firstCallPayload).toEqual({ sub: 'user-uuid', role: 'user' });
      expect(firstCallPayload).not.toHaveProperty('provider');
    });

    it('adds the device session id as sid when one is recorded', () => {
      const jwtService = makeJwtService();
      const service = makeService(
        makeDb(),
        jwtService,
        makeConfigService({
          'jwt.accessExpiresIn': '15m',
          'jwt.refreshExpiresIn': '30d',
          'jwt.refreshSecret': 'refresh-secret',
        }),
      );

      (
        service as unknown as {
          issueTokens(u: UserRow, sessionId: string | null): unknown;
        }
      ).issueTokens(makeUser(), 'session-1');

      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
      const firstCallPayload = jwtService.sign.mock.calls[0][0];
      expect(firstCallPayload).toEqual({
        sub: 'user-uuid',
        role: 'user',
        sid: 'session-1',
        // Generation 0 for a fresh session; every refresh bumps it.
        gen: 0,
      });
    });
  });

  describe('loginWithPassword', () => {
    beforeEach(() => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    });

    afterEach(() => {
      jest.clearAllMocks();
    });

    it('throws UnauthorizedException when user has deletedAt set', async () => {
      const deletedUser = makeUser({ deletedAt: new Date() });
      const db = makeDb();
      db.select.mockReturnValue({
        from: () => ({
          where: () => ({ limit: () => Promise.resolve([deletedUser]) }),
        }),
      });

      const service = makeService(db, makeJwtService(), makeConfigService());

      await expect(
        service.loginWithPassword({ identifier: 'testuser', password: 'pass' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('includes "deactivated" message for deleted accounts', async () => {
      const deletedUser = makeUser({ deletedAt: new Date() });
      const db = makeDb();
      db.select.mockReturnValue({
        from: () => ({
          where: () => ({ limit: () => Promise.resolve([deletedUser]) }),
        }),
      });

      const service = makeService(db, makeJwtService(), makeConfigService());

      await expect(
        service.loginWithPassword({ identifier: 'testuser', password: 'pass' }),
      ).rejects.toThrow('Account deactivated');
    });

    it('records the device and returns newDevice from the login result', async () => {
      const user = makeUser();
      const db = makeDb();
      db.select.mockReturnValue({
        from: () => ({
          where: () => ({ limit: () => Promise.resolve([user]) }),
        }),
      });
      const loginDevices = makeLoginDevices();
      loginDevices.recordLogin.mockResolvedValue({
        isNewDevice: true,
        sessionId: 'session-1',
      });
      const service = makeService(
        db,
        makeJwtService(),
        makeConfigService(),
        loginDevices,
      );
      const device = { id: 'device-12345678', name: 'Chrome on Linux' };

      const result = await service.loginWithPassword(
        { identifier: 'testuser', password: 'pass' },
        device,
      );

      expect(result.newDevice).toBe(true);
      expect(result.user).not.toHaveProperty('passwordHash');
      expect(result.user).not.toHaveProperty('tokensValidAfter');
      expect(loginDevices.recordLogin).toHaveBeenCalledWith(user.id, device);
    });

    it('does not record a device when the password is wrong', async () => {
      const user = makeUser();
      const db = makeDb();
      db.select.mockReturnValue({
        from: () => ({
          where: () => ({ limit: () => Promise.resolve([user]) }),
        }),
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);
      const loginDevices = makeLoginDevices();
      const service = makeService(
        db,
        makeJwtService(),
        makeConfigService(),
        loginDevices,
      );

      await expect(
        service.loginWithPassword({
          identifier: 'testuser',
          password: 'wrong-pass',
        }),
      ).rejects.toThrow(UnauthorizedException);
      expect(loginDevices.recordLogin).not.toHaveBeenCalled();
    });
  });
});

describe('AuthService per-account lockout', () => {
  function makeUserLookup(user: UserRow | null) {
    const db = makeDb();
    db.select.mockReturnValue({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve(user ? [user] : []),
        }),
      }),
    });
    return db;
  }

  async function failLogin(
    service: AuthService,
    identifier: string,
  ): Promise<unknown> {
    try {
      await service.loginWithPassword({ identifier, password: 'wrong-pass' });
      throw new Error('expected the login to fail');
    } catch (err) {
      return err;
    }
  }

  it('locks the identifier after five failures with a 429 and retryAfterSeconds', async () => {
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);
    const db = makeUserLookup(makeUser());
    const redis = new FakeLockoutRedis();
    const lockout = makeLockout(redis);
    const service = makeService(
      db,
      makeJwtService(),
      makeConfigService(),
      makeLoginDevices(),
      makeSupabase(),
      makeNotifications(),
      lockout,
    );

    for (let attempt = 0; attempt < 5; attempt++) {
      await expect(
        service.loginWithPassword({
          // Mixed case on purpose: the lockout key is normalized.
          identifier: attempt % 2 === 0 ? 'SokDara' : 'sokdara',
          password: 'wrong-pass',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }

    const locked = await failLogin(service, 'sokdara');
    expect(locked).toBeInstanceOf(HttpException);
    const exception = locked as HttpException;
    expect(exception.getStatus()).toBe(429);
    expect(exception.getResponse()).toMatchObject({
      code: 'ACCOUNT_LOCKED',
      retryAfterSeconds: 60,
    });

    // The lock is enforced BEFORE any credential work: no bcrypt call for the
    // rejected attempt.
    const compareCalls = (bcrypt.compare as jest.Mock).mock.calls.length;
    await failLogin(service, 'SOKDARA');
    expect((bcrypt.compare as jest.Mock).mock.calls.length).toBe(compareCalls);

    // The lock expires on its own.
    redis.advance(60_000);
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);
    await expect(
      service.loginWithPassword({ identifier: 'sokdara', password: 'wrong' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('does not lock a different identifier', async () => {
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);
    const db = makeUserLookup(makeUser());
    const service = makeService(
      db,
      makeJwtService(),
      makeConfigService(),
      makeLoginDevices(),
      makeSupabase(),
      makeNotifications(),
      makeLockout(),
    );

    for (let attempt = 0; attempt < 5; attempt++) {
      await failLogin(service, 'victim');
    }
    await expect(failLogin(service, 'victim')).resolves.toBeInstanceOf(
      HttpException,
    );

    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    await expect(
      service.loginWithPassword({ identifier: 'bystander', password: 'pass' }),
    ).resolves.toMatchObject({ accessToken: 'signed-token' });
  });

  it('resets the counter after a successful login', async () => {
    const db = makeUserLookup(makeUser());
    const service = makeService(
      db,
      makeJwtService(),
      makeConfigService(),
      makeLoginDevices(),
      makeSupabase(),
      makeNotifications(),
      makeLockout(),
    );

    (bcrypt.compare as jest.Mock).mockResolvedValue(false);
    for (let attempt = 0; attempt < 4; attempt++) {
      await failLogin(service, 'testuser');
    }

    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    await service.loginWithPassword({
      identifier: 'testuser',
      password: 'pass',
    });

    // Four more failures would be the ninth inside the window: with the reset
    // they are counted from zero, so no lock yet.
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);
    for (let attempt = 0; attempt < 4; attempt++) {
      await expect(
        service.loginWithPassword({
          identifier: 'testuser',
          password: 'wrong',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }
  });

  it('gives unknown identifiers the same lockout shape as real accounts', async () => {
    const known = makeService(
      makeUserLookup(makeUser()),
      makeJwtService(),
      makeConfigService(),
      makeLoginDevices(),
      makeSupabase(),
      makeNotifications(),
      makeLockout(),
    );
    const unknown = makeService(
      makeUserLookup(null),
      makeJwtService(),
      makeConfigService(),
      makeLoginDevices(),
      makeSupabase(),
      makeNotifications(),
      makeLockout(),
    );
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);

    for (let attempt = 0; attempt < 5; attempt++) {
      await failLogin(known, 'testuser');
      await failLogin(unknown, 'ghost');
    }

    const knownError = (await failLogin(known, 'testuser')) as HttpException;
    const unknownError = (await failLogin(unknown, 'ghost')) as HttpException;

    expect(knownError.getStatus()).toBe(429);
    expect(unknownError.getStatus()).toBe(429);
    expect(unknownError.getResponse()).toEqual(knownError.getResponse());
    expect(unknownError.getResponse()).toMatchObject({
      code: 'ACCOUNT_LOCKED',
      retryAfterSeconds: 60,
    });
  });
});

describe('AuthService refresh', () => {
  const SID = '00000000-0000-4000-8000-000000000001';

  function makeRefreshService() {
    const db = makeDb();
    db.select.mockReturnValue({
      from: () => ({
        where: () => ({ limit: () => Promise.resolve([makeUser()]) }),
      }),
    });
    const jwtService = makeJwtService();
    const loginDevices = makeLoginDevices();
    const service = makeService(
      db,
      jwtService,
      makeConfigService({
        'jwt.accessExpiresIn': '15m',
        'jwt.refreshExpiresIn': '30d',
        'jwt.refreshSecret': 'refresh-secret',
      }),
      loginDevices,
    );
    return { service, jwtService, loginDevices };
  }

  it('rotates the generation and reissues tokens with the same sid', async () => {
    const { service, jwtService, loginDevices } = makeRefreshService();
    jwtService.verifyAsync.mockResolvedValue({
      sub: 'user-uuid',
      role: 'user',
      sid: SID,
      gen: 1,
    });

    await service.refresh({ refreshToken: 'token' });

    expect(loginDevices.rotateRefreshToken).toHaveBeenCalledWith(
      'user-uuid',
      SID,
      1,
    );
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const firstCallPayload = jwtService.sign.mock.calls[0][0];
    expect(firstCallPayload).toEqual({
      sub: 'user-uuid',
      role: 'user',
      sid: SID,
      gen: 1,
    });
  });

  it('treats a refresh token with no generation as the first one', async () => {
    const { service, jwtService, loginDevices } = makeRefreshService();
    jwtService.verifyAsync.mockResolvedValue({
      sub: 'user-uuid',
      role: 'user',
      sid: SID,
    });

    await service.refresh({ refreshToken: 'token' });

    expect(loginDevices.rotateRefreshToken).toHaveBeenCalledWith(
      'user-uuid',
      SID,
      0,
    );
  });

  it('rejects a replayed refresh token and keeps no session alive', async () => {
    const { service, jwtService, loginDevices } = makeRefreshService();
    jwtService.verifyAsync.mockResolvedValue({
      sub: 'user-uuid',
      role: 'user',
      sid: SID,
      gen: 1,
    });
    loginDevices.rotateRefreshToken.mockResolvedValue({ status: 'reuse' });

    await expect(service.refresh({ refreshToken: 'token' })).rejects.toThrow(
      'Refresh token reused',
    );
    expect(jwtService.sign).not.toHaveBeenCalled();
  });

  it('reissues at the winning generation when a parallel refresh lost the race', async () => {
    const { service, jwtService, loginDevices } = makeRefreshService();
    jwtService.verifyAsync.mockResolvedValue({
      sub: 'user-uuid',
      role: 'user',
      sid: SID,
      gen: 1,
    });
    loginDevices.rotateRefreshToken.mockResolvedValue({
      status: 'grace',
      epoch: 2,
    });

    await service.refresh({ refreshToken: 'token' });

    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const firstCallPayload = jwtService.sign.mock.calls[0][0];
    expect(firstCallPayload).toMatchObject({ sid: SID, gen: 2 });
  });

  it('rejects a sid whose device row was revoked', async () => {
    const { service, jwtService, loginDevices } = makeRefreshService();
    jwtService.verifyAsync.mockResolvedValue({
      sub: 'user-uuid',
      role: 'user',
      sid: SID,
    });
    loginDevices.rotateRefreshToken.mockResolvedValue({ status: 'unknown' });

    await expect(service.refresh({ refreshToken: 'token' })).rejects.toThrow(
      'Session revoked',
    );
    expect(jwtService.sign).not.toHaveBeenCalled();
  });

  it('rejects a negative or fractional generation before querying', async () => {
    const { service, jwtService, loginDevices } = makeRefreshService();

    for (const gen of [-1, 1.5]) {
      jwtService.verifyAsync.mockResolvedValue({
        sub: 'user-uuid',
        role: 'user',
        sid: SID,
        gen,
      });

      await expect(service.refresh({ refreshToken: 'token' })).rejects.toThrow(
        'Invalid session',
      );
    }
    expect(loginDevices.rotateRefreshToken).not.toHaveBeenCalled();
  });

  it('rejects a malformed sid before querying', async () => {
    const { service, jwtService, loginDevices } = makeRefreshService();
    jwtService.verifyAsync.mockResolvedValue({
      sub: 'user-uuid',
      role: 'user',
      sid: 'not-a-uuid',
    });

    await expect(service.refresh({ refreshToken: 'token' })).rejects.toThrow(
      'Invalid session',
    );
    expect(loginDevices.touchActiveSession).not.toHaveBeenCalled();
  });

  it('binds a legacy refresh token to an active device row', async () => {
    const { service, jwtService, loginDevices } = makeRefreshService();
    jwtService.verifyAsync.mockResolvedValue({
      sub: 'user-uuid',
      role: 'user',
    });
    loginDevices.findSessionByDeviceId.mockResolvedValue({
      sessionId: SID,
      revokedAt: null,
    });

    await service.refresh(
      { refreshToken: 'token' },
      { id: 'device-12345678', name: null },
    );

    expect(loginDevices.findSessionByDeviceId).toHaveBeenCalledWith(
      'user-uuid',
      'device-12345678',
    );
    expect(loginDevices.touchActiveSession).toHaveBeenCalledWith(
      'user-uuid',
      SID,
    );
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const firstCallPayload = jwtService.sign.mock.calls[0][0];
    expect(firstCallPayload).toMatchObject({ sid: SID });
  });
  it('rejects a legacy token whose known device row was revoked', async () => {
    const { service, jwtService, loginDevices } = makeRefreshService();
    jwtService.verifyAsync.mockResolvedValue({
      sub: 'user-uuid',
      role: 'user',
    });
    loginDevices.findSessionByDeviceId.mockResolvedValue({
      sessionId: SID,
      revokedAt: new Date(),
    });

    await expect(
      service.refresh(
        { refreshToken: 'token' },
        { id: 'device-12345678', name: null },
      ),
    ).rejects.toThrow('Session revoked');
    expect(jwtService.sign).not.toHaveBeenCalled();
  });

  it('grandfathers a legacy token with an unknown device', async () => {
    const { service, jwtService, loginDevices } = makeRefreshService();
    jwtService.verifyAsync.mockResolvedValue({
      sub: 'user-uuid',
      role: 'user',
    });
    loginDevices.findSessionByDeviceId.mockResolvedValue(null);

    await service.refresh(
      { refreshToken: 'token' },
      { id: 'device-12345678', name: null },
    );

    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const firstCallPayload = jwtService.sign.mock.calls[0][0];
    expect(firstCallPayload).toEqual({ sub: 'user-uuid', role: 'user' });
  });
});

describe('AuthService verifyPhoneOtp + requestLoginOtp', () => {
  const PHONE = '+85512345678';

  function makeSupabase() {
    return {
      verifyOtp: jest.fn().mockResolvedValue({
        data: { user: { id: 'dev', phone: PHONE } },
        error: null,
      }),
      signInWithOtp: jest.fn().mockResolvedValue({ data: {}, error: null }),
    };
  }

  function makeAuthService(
    db: ReturnType<typeof makeDb>,
    supabase: ReturnType<typeof makeSupabase>,
    loginDevices = makeLoginDevices(),
    notifications = makeNotifications(),
  ) {
    return new AuthService(
      db as never,
      makeJwtService() as never,
      makeConfigService() as never,
      supabase as never,
      loginDevices as never,
      makeOtpService() as never,
      makeOtpSender() as never,
      notifications as never,
      makeLockout() as never,
      makeSocialState() as never,
      makeSettings() as never,
    );
  }

  type InsertCapture = {
    values: Record<string, unknown>;
    set?: Record<string, unknown>;
  };

  function mockInsert(db: ReturnType<typeof makeDb>, row: UserRow) {
    let captured: InsertCapture | null = null;
    db.insert.mockImplementation(() => ({
      values: (v: Record<string, unknown>) => ({
        onConflictDoUpdate: (conf: { set: Record<string, unknown> }) => ({
          returning: () => {
            captured = { values: v, set: conf.set };
            return Promise.resolve([row]);
          },
        }),
        onConflictDoNothing: () => Promise.resolve(),
      }),
    }));
    return () => captured;
  }

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('verifyPhoneOtp — registration (new phone)', () => {
    it('insert carries passwordHash, names, and generated username', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-password');
      let selectCall = 0;
      const db = makeDb();
      db.select.mockImplementation(() => {
        selectCall++;
        // 1: banned-phone lookup → none; 2: existing-user check → none;
        // 3: recovery-window lookup (an account this phone could revive) →
        // none; 4: username probe → free; 5: the mirror's own ban re-check
        return {
          from: () => ({
            where: () => ({ limit: () => Promise.resolve([]) }),
          }),
        };
      });
      const supabase = makeSupabase();
      const service = makeAuthService(db, supabase);
      const getCapture = mockInsert(db, makeUser({ username: 'sok-dara' }));

      const result = await service.verifyPhoneOtp({
        phone: PHONE,
        token: '000000',
        password: 'password123',
        firstName: 'Sok',
        lastName: 'Dara',
      });

      expect(result.accessToken).toBe('signed-token');
      const captured = getCapture();
      expect(captured).not.toBeNull();
      expect(captured?.values).toMatchObject({
        primaryPhone: PHONE,
        passwordHash: 'hashed-password',
        firstName: 'Sok',
        lastName: 'Dara',
        username: 'sok-dara',
      });
      expect(selectCall).toBe(5);
    });

    it('omits username when names are absent', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-password');
      const db = makeDb();
      db.select.mockImplementation(() => ({
        from: () => ({
          where: () => ({ limit: () => Promise.resolve([]) }),
        }),
      }));
      const supabase = makeSupabase();
      const service = makeAuthService(db, supabase);
      const getCapture = mockInsert(db, makeUser());

      await service.verifyPhoneOtp({
        phone: PHONE,
        token: '000000',
        password: 'password123',
      });

      const captured = getCapture();
      expect(captured?.values).not.toHaveProperty('username');
      expect(captured?.values).not.toHaveProperty('firstName');
    });
  });

  describe('verifyPhoneOtp — login (existing phone)', () => {
    it('conflict update carries ONLY updatedAt — password/names/username can never be overwritten', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      const existing = makeUser({
        primaryPhone: PHONE,
        passwordHash: '$2b$10$hash',
      });
      let selectCall = 0;
      const db = makeDb();
      db.select.mockImplementation(() => {
        selectCall++;
        // 1: banned-phone lookup → not banned; 2: existing-user fetch;
        // 3: the mirror's own ban re-check → not banned
        const rows = selectCall === 2 ? [existing] : [];
        return {
          from: () => ({
            where: () => ({ limit: () => Promise.resolve(rows) }),
          }),
        };
      });
      const supabase = makeSupabase();
      const service = makeAuthService(db, supabase);
      const getCapture = mockInsert(db, existing);

      await service.verifyPhoneOtp({
        phone: PHONE,
        token: '000000',
        password: 'password123',
        // crafted replay payload — must be ignored on the conflict path
        firstName: 'Hacker',
        lastName: 'Hacker',
      });

      const captured = getCapture();
      expect(captured?.values).toEqual({ primaryPhone: PHONE });
      expect(captured?.set).toEqual({
        updatedAt: expect.any(Date) as unknown as Date,
      });
      expect(bcrypt.hash).not.toHaveBeenCalled();
      expect(selectCall).toBe(3); // no username probes
    });

    it('stamps phoneVerifiedAt on a successful login OTP (CLAUDE.md known gap, fixed here)', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      const existing = makeUser({
        primaryPhone: PHONE,
        passwordHash: '$2b$10$hash',
        phoneVerifiedAt: null,
      });
      let selectCall = 0;
      const db = makeDb();
      db.select.mockImplementation(() => {
        selectCall++;
        // 1: banned-phone lookup → not banned; 2: existing-user fetch;
        // 3: the mirror's own ban re-check → not banned
        const rows = selectCall === 2 ? [existing] : [];
        return {
          from: () => ({
            where: () => ({ limit: () => Promise.resolve(rows) }),
          }),
        };
      });
      const supabase = makeSupabase();
      const service = makeAuthService(db, supabase);
      mockInsert(db, existing);
      const updateSets: Record<string, unknown>[] = [];
      db.update.mockImplementation(() => ({
        set: (values: Record<string, unknown>) => {
          updateSets.push(values);
          return { where: () => Promise.resolve([]) };
        },
      }));

      await service.verifyPhoneOtp({
        phone: PHONE,
        token: '000000',
        password: 'password123',
      });

      expect(updateSets).toContainEqual({
        phoneVerifiedAt: expect.any(Date) as unknown as Date,
      });
    });

    it('propagates newDevice from the device recorder', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      const existing = makeUser({
        primaryPhone: PHONE,
        passwordHash: '$2b$10$hash',
      });
      let selectCall = 0;
      const db = makeDb();
      db.select.mockImplementation(() => {
        selectCall++;
        // 1: banned-phone lookup → not banned; 2: existing-user fetch;
        // 3: the mirror's own ban re-check → not banned
        const rows = selectCall === 2 ? [existing] : [];
        return {
          from: () => ({
            where: () => ({ limit: () => Promise.resolve(rows) }),
          }),
        };
      });
      const supabase = makeSupabase();
      const loginDevices = makeLoginDevices();
      loginDevices.recordLogin.mockResolvedValue({
        isNewDevice: true,
        sessionId: 'session-1',
      });
      const service = makeAuthService(db, supabase, loginDevices);
      mockInsert(db, existing);
      const device = { id: 'device-12345678', name: 'Chrome on Linux' };

      const result = await service.verifyPhoneOtp(
        { phone: PHONE, token: '000000', password: 'password123' },
        device,
      );

      expect(result.newDevice).toBe(true);
      expect(loginDevices.recordLogin).toHaveBeenCalledWith(
        existing.id,
        device,
      );
    });

    it('wrong password → 401 and Supabase OTP is never consumed', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);
      const db = makeDb();
      let selectCall = 0;
      db.select.mockImplementation(() => {
        selectCall++;
        // 1: banned-phone lookup → not banned; 2: existing-user fetch
        const rows =
          selectCall === 1
            ? []
            : [makeUser({ primaryPhone: PHONE, passwordHash: '$2b$10$hash' })];
        return {
          from: () => ({
            where: () => ({ limit: () => Promise.resolve(rows) }),
          }),
        };
      });
      const supabase = makeSupabase();
      const service = makeAuthService(db, supabase);

      await expect(
        service.verifyPhoneOtp({
          phone: PHONE,
          token: '000000',
          password: 'wrong-pass',
        }),
      ).rejects.toThrow(new UnauthorizedException('Invalid or expired OTP'));
      expect(supabase.verifyOtp).not.toHaveBeenCalled();
      expect(db.insert).not.toHaveBeenCalled();
    });

    describe('security.otp_verified notification', () => {
      it('notifies the verifying user with phone, method and timestamp', async () => {
        (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-password');
        const db = makeDb();
        db.select.mockImplementation(() => ({
          from: () => ({
            where: () => ({ limit: () => Promise.resolve([]) }),
          }),
        }));
        const supabase = makeSupabase();
        const notifications = makeNotifications();
        const service = makeAuthService(
          db,
          supabase,
          makeLoginDevices(),
          notifications,
        );
        mockInsert(db, makeUser({ username: 'sok-dara' }));

        await service.verifyPhoneOtp({
          phone: PHONE,
          token: '000000',
          password: 'password123',
          firstName: 'Sok',
          lastName: 'Dara',
        });

        expect(notifications.notify).toHaveBeenCalledTimes(1);
        expect(notifications.notify).toHaveBeenCalledWith({
          userId: 'user-uuid',
          type: 'security.otp_verified',
          title: 'Phone verified',
          body: `Your phone number ${PHONE} was verified with a one-time code.`,
          data: {
            phone: PHONE,
            method: 'sms',
            // Any ISO timestamp; the matcher is `any` by design.
            verifiedAt: expect.any(String) as unknown as string,
          },
        });
      });

      it('raises no notification when the OTP is rejected', async () => {
        const db = makeDb();
        db.select.mockImplementation(() => ({
          from: () => ({
            where: () => ({ limit: () => Promise.resolve([]) }),
          }),
        }));
        const supabase = makeSupabase();
        supabase.verifyOtp.mockResolvedValue({
          data: { user: null },
          error: { message: 'Invalid OTP' },
        });
        const notifications = makeNotifications();
        const service = makeAuthService(
          db,
          supabase,
          makeLoginDevices(),
          notifications,
        );

        await expect(
          service.verifyPhoneOtp({
            phone: PHONE,
            token: '000000',
            password: 'password123',
          }),
        ).rejects.toThrow('Invalid or expired OTP');

        expect(notifications.notify).not.toHaveBeenCalled();
        expect(db.insert).not.toHaveBeenCalled();
      });
    });

    it('legacy bare user is completed in place — password set, username generated, insert never called', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-password');
      let selectCall = 0;
      const db = makeDb();
      db.select.mockImplementation(() => {
        selectCall++;
        // 1: banned-phone lookup → not banned; 2: existing-user fetch (bare
        // legacy account); 3: username probe → free
        if (selectCall === 2) {
          return {
            from: () => ({
              where: () => ({
                limit: () =>
                  Promise.resolve([
                    makeUser({
                      primaryPhone: PHONE,
                      passwordHash: null,
                      username: null,
                    }),
                  ]),
              }),
            }),
          };
        }
        // username probe → free
        return {
          from: () => ({
            where: () => ({ limit: () => Promise.resolve([]) }),
          }),
        };
      });
      let capturedSet: Record<string, unknown> = {};
      db.update.mockImplementation(() => ({
        set: (data: Record<string, unknown>) => {
          capturedSet = data;
          return {
            where: () => ({
              returning: () =>
                Promise.resolve([
                  makeUser({
                    primaryPhone: PHONE,
                    username: 'legacy-user',
                    passwordHash: 'hashed-password',
                  }),
                ]),
            }),
          };
        },
      }));
      const supabase = makeSupabase();
      const service = makeAuthService(db, supabase);

      const result = await service.verifyPhoneOtp({
        phone: PHONE,
        token: '000000',
        password: 'password123',
        firstName: 'Legacy',
        lastName: 'User',
      });

      expect(result.accessToken).toBe('signed-token');
      expect(capturedSet).toMatchObject({
        passwordHash: 'hashed-password',
        firstName: 'Legacy',
        lastName: 'User',
        username: 'legacy-user',
      });
      expect(db.insert).not.toHaveBeenCalled();
      expect(supabase.verifyOtp).toHaveBeenCalledTimes(1);
    });
  });

  describe('requestLoginOtp', () => {
    it('sends OTP after password validates', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      const db = makeDb();
      let selectCall = 0;
      db.select.mockImplementation(() => {
        selectCall++;
        // 1: the account lookup; 2: the post-credential ban check → not
        // banned (this path checks the ban *after* the password on purpose)
        const rows =
          selectCall === 1
            ? [makeUser({ primaryPhone: PHONE, passwordHash: '$2b$10$hash' })]
            : [];
        return {
          from: () => ({
            where: () => ({ limit: () => Promise.resolve(rows) }),
          }),
        };
      });
      const supabase = makeSupabase();
      const service = makeAuthService(db, supabase);

      await expect(
        service.requestLoginOtp({ phone: PHONE, password: 'password123' }),
      ).resolves.toEqual({ otpSent: true });
      expect(supabase.signInWithOtp).toHaveBeenCalledWith(PHONE);
    });

    it('unknown phone → 401, no OTP sent', async () => {
      const db = makeDb();
      db.select.mockImplementation(() => ({
        from: () => ({
          where: () => ({ limit: () => Promise.resolve([]) }),
        }),
      }));
      const supabase = makeSupabase();
      const service = makeAuthService(db, supabase);

      await expect(
        service.requestLoginOtp({ phone: PHONE, password: 'password123' }),
      ).rejects.toThrow('INVALID_CREDENTIALS');
      expect(supabase.signInWithOtp).not.toHaveBeenCalled();
    });

    it('wrong password → 401, no OTP sent', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);
      const db = makeDb();
      db.select.mockImplementation(() => ({
        from: () => ({
          where: () => ({
            limit: () =>
              Promise.resolve([
                makeUser({ primaryPhone: PHONE, passwordHash: '$2b$10$hash' }),
              ]),
          }),
        }),
      }));
      const supabase = makeSupabase();
      const service = makeAuthService(db, supabase);

      await expect(
        service.requestLoginOtp({ phone: PHONE, password: 'wrong-pass' }),
      ).rejects.toThrow('INVALID_CREDENTIALS');
      expect(supabase.signInWithOtp).not.toHaveBeenCalled();
    });
  });

  describe('suspension refusal', () => {
    it('refuses a suspended account after a correct password', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      const suspended = makeUser({
        primaryPhone: PHONE,
        status: 'suspended',
        statusReason: 'Reported: Scam',
      });
      const db = makeDb();
      db.select.mockImplementation(() => ({
        from: () => ({
          where: () => ({ limit: () => Promise.resolve([suspended]) }),
        }),
      }));
      const service = makeService(db, makeJwtService(), makeConfigService());

      await expect(
        service.loginWithPassword({
          identifier: 'testuser',
          password: 'password123',
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'ACCOUNT_SUSPENDED',
          details: { reason: 'Reported: Scam' },
        },
      });
    });

    it('hides the suspension behind the password check', async () => {
      // A wrong password must look like any other bad credential: the refusal
      // cannot be used to discover that an identifier belongs to an account.
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);
      const suspended = makeUser({ primaryPhone: PHONE, status: 'suspended' });
      const db = makeDb();
      db.select.mockImplementation(() => ({
        from: () => ({
          where: () => ({ limit: () => Promise.resolve([suspended]) }),
        }),
      }));
      const service = makeService(db, makeJwtService(), makeConfigService());

      await expect(
        service.loginWithPassword({
          identifier: 'testuser',
          password: 'wrong-password',
        }),
      ).rejects.toThrow('INVALID_CREDENTIALS');
    });

    it('refuses a suspended account on the OTP path only after the code checks out', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      const suspended = makeUser({
        primaryPhone: PHONE,
        status: 'suspended',
        statusReason: 'Reported: Scam',
      });
      let selectCall = 0;
      const db = makeDb();
      db.select.mockImplementation(() => {
        selectCall++;
        // 1: banned-phone lookup; 2: the existing-account lookup.
        const rows = selectCall === 1 ? [] : [suspended];
        return {
          from: () => ({
            where: () => ({ limit: () => Promise.resolve(rows) }),
          }),
        };
      });
      const supabase = makeSupabase();
      const service = makeAuthService(db, supabase);

      await expect(
        service.verifyPhoneOtp({
          phone: PHONE,
          token: '000000',
          password: 'password123',
        }),
      ).rejects.toMatchObject({
        response: { code: 'ACCOUNT_SUSPENDED' },
      });
      // The refusal must sit BEHIND the code check: asserting only the error
      // would let the guard move above verification without failing.
      expect(supabase.verifyOtp).toHaveBeenCalledTimes(1);
    });
  });

  describe('verifyPhoneOtp — an account inside its recovery window', () => {
    it('revives it instead of creating a second account for the number', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      const recoverable = makeUser({
        primaryPhone: PHONE,
        deletedAt: new Date(),
        status: 'deleted',
      });
      let selectCall = 0;
      const db = makeDb();
      db.select.mockImplementation(() => {
        selectCall++;
        // 1: banned-phone lookup → not banned; 2: the active-account lookup
        // → none; 3: the recovery lookup → the deleted account (the WHERE
        // that makes it *recoverable* — window and surviving phone — is SQL
        // and is exercised against the database).
        const rows = selectCall <= 2 ? [] : [recoverable];
        return {
          from: () => ({
            where: () => ({ limit: () => Promise.resolve(rows) }),
          }),
        };
      });
      const sets: Record<string, unknown>[] = [];
      db.update.mockImplementation(() => ({
        set: (values: Record<string, unknown>) => {
          sets.push(values);
          return {
            where: () => ({
              returning: () => Promise.resolve([{ ...recoverable, ...values }]),
            }),
          };
        },
      }));
      const supabase = makeSupabase();
      const service = makeAuthService(db, supabase);

      const result = await service.verifyPhoneOtp({
        phone: PHONE,
        token: '000000',
        password: 'password123',
      });

      expect(result.accessToken).toBe('signed-token');
      expect(sets).toContainEqual({
        status: 'active',
        deletedAt: null,
      });
      // The whole point: no `users` insert, so the phone never forks into a
      // fresh account while the old row is still waiting to be purged.
      expect(db.insert).not.toHaveBeenCalled();
    });

    it('still checks the password before burning an OTP attempt', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);
      const db = makeDb();
      let selectCall = 0;
      db.select.mockImplementation(() => {
        selectCall++;
        return {
          from: () => ({
            where: () => ({
              limit: () =>
                Promise.resolve(
                  selectCall <= 2
                    ? []
                    : [
                        makeUser({
                          primaryPhone: PHONE,
                          deletedAt: new Date(),
                        }),
                      ],
                ),
            }),
          }),
        };
      });
      const supabase = makeSupabase();
      const service = makeAuthService(db, supabase);

      await expect(
        service.verifyPhoneOtp({
          phone: PHONE,
          token: '000000',
          password: 'wrong-pass',
        }),
      ).rejects.toThrow(new UnauthorizedException('Invalid or expired OTP'));
      expect(supabase.verifyOtp).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
    });
  });
});

describe('AuthService reactivation on password login', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  function mockReactivation(db: ReturnType<typeof makeDb>, recovered: UserRow) {
    let selectCall = 0;
    db.select.mockImplementation(() => {
      selectCall++;
      // 1: no active account matches; 2: the recovery lookup finds the
      // deleted one. The window and the surviving-phone test live in that
      // query's WHERE, which the mock bypasses.
      const rows = selectCall === 1 ? [] : [recovered];
      return {
        from: () => ({ where: () => ({ limit: () => Promise.resolve(rows) }) }),
      };
    });

    const sets: Record<string, unknown>[] = [];
    db.update.mockImplementation(() => ({
      set: (values: Record<string, unknown>) => {
        sets.push(values);
        return {
          where: () => ({
            returning: () => Promise.resolve([{ ...recovered, ...values }]),
          }),
        };
      },
    }));
    return sets;
  }

  it('pins the revival predicate that keeps a suspension intact', async () => {
    // The UPDATE writes `status: 'active'`, so the WHERE is the only thing
    // stopping it from lifting a suspension — and requiring exactly
    // `status='deleted'` there stranded an account an admin had set active.
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    const recovered = makeUser({
      primaryPhone: '+85512345678',
      deletedAt: new Date(),
      status: 'deleted',
    });
    const db = makeDb();
    mockReactivation(db, recovered);
    let reviveWhere: unknown;
    db.update.mockImplementation(() => ({
      set: (values: Record<string, unknown>) => ({
        where: (condition: unknown) => {
          reviveWhere = condition;
          return {
            returning: () =>
              Promise.resolve([{ ...recovered, ...values } as UserRow]),
          };
        },
      }),
    }));
    const service = makeService(db, makeJwtService(), makeConfigService());

    await service.loginWithPassword({
      identifier: 'testuser',
      password: 'password123',
    });

    const { sql, params } = compileWhere(reviveWhere);
    expect(sql).toContain('"deleted_at" is not null');
    expect(sql).toContain('"status" <>');
    expect(params).toContain('suspended');
  });

  it('refuses a suspended account even though it is also soft-deleted', async () => {
    // Self-delete keeps the phone, and staff can suspend such a row. Reviving
    // it would erase a suspension nobody lifted.
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    const suspended = makeUser({
      primaryPhone: '+85512345678',
      deletedAt: new Date(),
      status: 'suspended',
      statusReason: 'Reported: Scam',
    });
    const db = makeDb();
    mockReactivation(db, suspended);
    const service = makeService(db, makeJwtService(), makeConfigService());

    await expect(
      service.loginWithPassword({
        identifier: 'testuser',
        password: 'password123',
      }),
    ).rejects.toMatchObject({
      response: { code: 'ACCOUNT_SUSPENDED' },
    });
  });

  it('does not report success while the deletion marker survives', async () => {
    // The UPDATE matched nothing (status is not revivable) — handing out
    // tokens would answer "success" and then 401 every request forever.
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    const stranded = makeUser({
      primaryPhone: '+85512345678',
      deletedAt: new Date(),
      status: 'deleted',
    });
    const db = makeDb();
    mockReactivation(db, stranded);
    // The revival UPDATE returns no row, so `revive` re-reads the row.
    db.update.mockImplementation(() => ({
      set: () => ({ where: () => ({ returning: () => Promise.resolve([]) }) }),
    }));
    let selectCall = 0;
    db.select.mockImplementation(() => {
      selectCall++;
      const rows = selectCall === 1 ? [] : [stranded];
      return {
        from: () => ({ where: () => ({ limit: () => Promise.resolve(rows) }) }),
      };
    });
    const service = makeService(db, makeJwtService(), makeConfigService());

    await expect(
      service.loginWithPassword({
        identifier: 'testuser',
        password: 'password123',
      }),
    ).rejects.toThrow('INVALID_CREDENTIALS');
  });

  it('clears the deletion and signs the owner back in', async () => {
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    const deleted = makeUser({
      primaryPhone: '+85512345678',
      deletedAt: new Date(),
      status: 'deleted',
    });
    const db = makeDb();
    const sets = mockReactivation(db, deleted);
    const service = makeService(db, makeJwtService(), makeConfigService());

    const result = await service.loginWithPassword({
      identifier: 'testuser',
      password: 'password123',
    });

    expect(result.accessToken).toBe('signed-token');
    expect(result.user.status).toBe('active');
    expect(sets).toContainEqual({ status: 'active', deletedAt: null });
  });

  it('does not sign in someone whose password no longer matches', async () => {
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);
    const db = makeDb();
    mockReactivation(
      db,
      makeUser({ deletedAt: new Date(), status: 'deleted' }),
    );
    const service = makeService(db, makeJwtService(), makeConfigService());

    await expect(
      service.loginWithPassword({
        identifier: 'testuser',
        password: 'wrong-pass',
      }),
    ).rejects.toThrow(UnauthorizedException);
    // Still deleted — a failed attempt must not quietly undo the deletion.
    expect(db.update).not.toHaveBeenCalled();
  });

  it('rejects identifiers that match nothing at all', async () => {
    const db = makeDb();
    db.select.mockImplementation(() => ({
      from: () => ({ where: () => ({ limit: () => Promise.resolve([]) }) }),
    }));
    const service = makeService(db, makeJwtService(), makeConfigService());

    await expect(
      service.loginWithPassword({ identifier: 'nobody', password: 'x' }),
    ).rejects.toThrow(UnauthorizedException);
    expect(db.update).not.toHaveBeenCalled();
  });
});

describe('VerifyOtpDto validation', () => {
  it('rejects a missing password', async () => {
    const errors = await validate(
      plainToInstance(VerifyOtpDto, { phone: '+85512345678', token: '000000' }),
    );
    expect(errors.length).toBeGreaterThan(0);
  });

  it('rejects a short password', async () => {
    const errors = await validate(
      plainToInstance(VerifyOtpDto, {
        phone: '+85512345678',
        token: '000000',
        password: 'short',
      }),
    );
    expect(errors.length).toBeGreaterThan(0);
  });

  it('accepts the registration mode and rejects an unknown one', async () => {
    const valid = await validate(
      plainToInstance(VerifyOtpDto, {
        phone: '+85512345678',
        token: '000000',
        password: 'password123',
        mode: 'register',
      }),
    );
    expect(valid).toHaveLength(0);

    const invalid = await validate(
      plainToInstance(VerifyOtpDto, {
        phone: '+85512345678',
        token: '000000',
        password: 'password123',
        mode: 'signup',
      }),
    );
    expect(invalid.length).toBeGreaterThan(0);
  });
});

describe('AuthService.findById', () => {
  it('reports verifiedAccount from the active subscription probe', async () => {
    const db = makeDb();
    let call = 0;
    db.select.mockImplementation(() => {
      call++;
      const rows = call === 1 ? [makeUser()] : [{ id: 'sub-1' }];
      return {
        from: () => ({
          where: () => ({ limit: () => Promise.resolve(rows) }),
        }),
      };
    });
    const service = makeService(db, makeJwtService(), makeConfigService());

    const me = await service.findById('user-uuid');

    expect(me.verifiedAccount).toBe(true);
  });
});

describe('AuthService social login', () => {
  function makeSocialDb(
    opts: {
      providerUser?: UserRow | null;
      emailUser?: UserRow | null;
      createdUser?: UserRow;
    } = {},
  ) {
    type InsertChain = {
      values: jest.Mock;
      onConflictDoUpdate: jest.Mock;
      onConflictDoNothing: jest.Mock;
      returning: jest.Mock;
    };
    type SelectChain = {
      from: jest.Mock;
      innerJoin: jest.Mock;
      where: jest.Mock;
      limit: jest.Mock;
    };

    const insert = jest.fn((): InsertChain => {
      const chain: InsertChain = {
        values: jest.fn(() => chain),
        onConflictDoUpdate: jest.fn(() => chain),
        onConflictDoNothing: jest.fn(() => chain),
        returning: jest.fn().mockResolvedValue([
          opts.createdUser ??
            makeUser({
              email: 'new@example.com',
              emailVerifiedAt: new Date(),
            }),
        ]),
      };
      return chain;
    });

    const select = jest.fn((): SelectChain => {
      let providerQuery = false;
      const chain: SelectChain = {
        from: jest.fn(() => chain),
        innerJoin: jest.fn(() => {
          providerQuery = true;
          return chain;
        }),
        where: jest.fn(() => chain),
        limit: jest.fn(() =>
          Promise.resolve(
            providerQuery
              ? opts.providerUser
                ? [{ user: opts.providerUser }]
                : []
              : opts.emailUser
                ? [opts.emailUser]
                : [],
          ),
        ),
      };
      return chain;
    });

    return { select, insert, update: jest.fn(), delete: jest.fn() };
  }

  function makeSocialUser(overrides: Record<string, unknown> = {}) {
    return {
      id: 'supabase-user-id',
      email: 'staff@example.com',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      identities: [{ provider: 'google' }],
      app_metadata: { provider: 'google' },
      ...overrides,
    };
  }

  function makeSocialSupabase(user: Record<string, unknown>) {
    return makeSupabase({
      getUser: jest.fn().mockResolvedValue({
        data: { user },
        error: null,
      }),
      signInWithOAuth: jest.fn().mockResolvedValue({
        data: {
          url: 'https://supabase.example/auth/v1/authorize?provider=google',
        },
        error: null,
      }),
    });
  }

  const googleDto = {
    provider: 'google' as const,
    accessToken: 'supabase-access-token',
    state: 's'.repeat(32),
  };

  it('forwards the redirectTo to Supabase when the origin is allowed', async () => {
    const supabase = makeSocialSupabase(makeSocialUser());
    const config = makeConfigService({
      frontendOrigins: ['http://localhost:3001'],
    });
    const service = makeService(
      makeDb(),
      makeJwtService(),
      config,
      undefined,
      supabase,
    );

    await service.getSocialAuthUrl(
      'google',
      'http://localhost:3001/en/auth/callback/google',
    );

    expect(supabase.signInWithOAuth).toHaveBeenCalledWith(
      'google',
      'http://localhost:3001/en/auth/callback/google',
    );
  });

  it('rejects a redirect origin that is not allow-listed', async () => {
    const supabase = makeSocialSupabase(makeSocialUser());
    const config = makeConfigService({
      frontendOrigins: ['http://localhost:3001'],
    });
    const service = makeService(
      makeDb(),
      makeJwtService(),
      config,
      undefined,
      supabase,
    );

    await expect(
      service.getSocialAuthUrl(
        'google',
        'https://evil.example/en/auth/callback/google',
      ),
    ).rejects.toThrow('INVALID_REDIRECT_URI');
    expect(supabase.signInWithOAuth).not.toHaveBeenCalled();
  });

  it('rejects a redirect protocol that is not http(s)', async () => {
    const service = makeService(
      makeDb(),
      makeJwtService(),
      makeConfigService(),
      undefined,
      makeSocialSupabase(makeSocialUser()),
    );

    await expect(
      service.getSocialAuthUrl('google', 'javascript:alert(1)'),
    ).rejects.toThrow('INVALID_REDIRECT_URI');
  });

  it('rejects an unsupported provider', async () => {
    const service = makeService(
      makeDb(),
      makeJwtService(),
      makeConfigService(),
      undefined,
      makeSupabase(),
    );

    await expect(service.getSocialAuthUrl('github')).rejects.toThrow(
      'UNSUPPORTED_PROVIDER',
    );
  });

  it('returns the minted state beside the authorize URL', async () => {
    const supabase = makeSocialSupabase(makeSocialUser());
    const socialState = makeSocialState();
    const service = makeService(
      makeDb(),
      makeJwtService(),
      makeConfigService({ frontendOrigins: ['http://localhost:3001'] }),
      undefined,
      supabase,
      undefined,
      undefined,
      socialState,
    );

    const result = await service.getSocialAuthUrl(
      'google',
      'http://localhost:3001/en/auth/callback/google',
    );

    expect(socialState.issue).toHaveBeenCalledWith('google');
    expect(result).toEqual({
      url: 'https://supabase.example/auth/v1/authorize?provider=google',
      state: 's'.repeat(32),
    });
  });

  it('rejects a callback whose state was never minted here', async () => {
    const supabase = makeSocialSupabase(makeSocialUser());
    const service = makeService(
      makeDb(),
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
      undefined,
      undefined,
      makeSocialState(false),
    );

    await expect(service.handleSocialCallback(googleDto)).rejects.toThrow(
      'INVALID_OAUTH_STATE',
    );
    // The provider call is never reached: an unproven flow costs no lookups.
    expect(supabase.getUser).not.toHaveBeenCalled();
  });

  it('rejects a token whose identity does not match the claimed provider', async () => {
    const supabase = makeSocialSupabase(
      makeSocialUser({ identities: [{ provider: 'facebook' }] }),
    );
    const service = makeService(
      makeDb(),
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
    );

    await expect(service.handleSocialCallback(googleDto)).rejects.toThrow(
      'SOCIAL_PROVIDER_MISMATCH',
    );
  });

  it('rejects an unconfirmed social email', async () => {
    const supabase = makeSocialSupabase(
      makeSocialUser({ email_confirmed_at: undefined }),
    );
    const db = makeSocialDb();
    const service = makeService(
      db,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
    );

    await expect(service.handleSocialCallback(googleDto)).rejects.toThrow(
      'SOCIAL_EMAIL_UNVERIFIED',
    );
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('admin mode never creates an account and answers uniformly', async () => {
    const supabase = makeSocialSupabase(makeSocialUser());
    const db = makeSocialDb({ providerUser: null, emailUser: null });
    const service = makeService(
      db,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
    );

    await expect(
      service.handleSocialCallback({ ...googleDto, mode: 'admin' }),
    ).rejects.toThrow('SOCIAL_LOGIN_NOT_ALLOWED');
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('admin mode rejects a non-staff account', async () => {
    const supabase = makeSocialSupabase(makeSocialUser());
    const db = makeSocialDb({
      providerUser: null,
      emailUser: makeUser({ email: 'staff@example.com', role: 'user' }),
    });
    const service = makeService(
      db,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
    );

    await expect(
      service.handleSocialCallback({ ...googleDto, mode: 'admin' }),
    ).rejects.toThrow('SOCIAL_LOGIN_NOT_ALLOWED');
  });

  it('admin mode signs in an existing staff account', async () => {
    const supabase = makeSocialSupabase(makeSocialUser());
    const staff = makeUser({ email: 'staff@example.com', role: 'admin' });
    const db = makeSocialDb({ providerUser: null, emailUser: staff });
    const config = makeConfigService({
      'jwt.accessExpiresIn': '15m',
      'jwt.refreshExpiresIn': '30d',
      'jwt.refreshSecret': 'refresh-secret',
    });
    const service = makeService(
      db,
      makeJwtService(),
      config,
      undefined,
      supabase,
    );

    const result = await service.handleSocialCallback({
      ...googleDto,
      mode: 'admin',
    });

    expect(result.user.id).toBe('user-uuid');
    expect(result.accessToken).toBe('signed-token');
  });

  it('user mode links an existing account by lower-cased email', async () => {
    const supabase = makeSocialSupabase(
      makeSocialUser({ email: 'Staff@Example.com' }),
    );
    const existing = makeUser({
      email: 'staff@example.com',
      emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
    });
    const db = makeSocialDb({ providerUser: null, emailUser: existing });
    const service = makeService(
      db,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
    );

    const result = await service.handleSocialCallback(googleDto);

    expect(result.user.id).toBe(existing.id);
    // The email match wins; only the provider link is inserted.
    expect(db.insert).toHaveBeenCalledTimes(1);
  });

  it('user mode refuses to link an account whose local email is unverified', async () => {
    const supabase = makeSocialSupabase(makeSocialUser());
    // An attacker can write any email through PATCH /users/me: this row holds
    // the victim's address but never proved it.
    const unverified = makeUser({
      email: 'staff@example.com',
      emailVerifiedAt: null,
    });
    const db = makeSocialDb({ providerUser: null, emailUser: unverified });
    const service = makeService(
      db,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
    );

    const thrown = await service
      .handleSocialCallback(googleDto)
      .catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(ConflictException);
    const response = (thrown as ConflictException).getResponse() as {
      code: string;
      message: string;
    };
    expect(response.code).toBe('EMAIL_LINK_REQUIRED');
    expect(response.message).toContain('link this provider from Settings');
    // Neither the provider link nor a second user row is written.
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('stamps a brand-new social account email as verified', async () => {
    const supabase = makeSocialSupabase(
      makeSocialUser({ email: 'new@example.com' }),
    );
    const db = makeSocialDb({
      providerUser: null,
      emailUser: null,
      createdUser: makeUser({
        id: 'created-user',
        email: 'new@example.com',
        emailVerifiedAt: new Date(),
      }),
    });
    const service = makeService(
      db,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
    );

    await service.handleSocialCallback(googleDto);

    // The row insert (index 0) carries the stamp; the provider link is the
    // second insert and must not touch it.
    const values = (db.insert.mock.results[0].value as { values: jest.Mock })
      .values;
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'new@example.com',
        emailVerifiedAt: expect.any(Date) as unknown as Date,
      }),
    );
  });

  it('refuses when a concurrent first login owns the email unverified', async () => {
    const supabase = makeSocialSupabase(makeSocialUser());
    const db = makeSocialDb({
      providerUser: null,
      emailUser: null, // the SELECT missed it; the upsert finds it
      createdUser: makeUser({
        id: 'unverified-owner',
        email: 'staff@example.com',
        emailVerifiedAt: null,
      }),
    });
    const service = makeService(
      db,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
    );

    const thrown = await service
      .handleSocialCallback(googleDto)
      .catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(ConflictException);
    // Only the user upsert ran; no provider link was written.
    expect(db.insert).toHaveBeenCalledTimes(1);
  });

  it('user mode reuses the provider link before the email', async () => {
    const supabase = makeSocialSupabase(makeSocialUser());
    const linked = makeUser({ email: 'old@example.com' });
    const db = makeSocialDb({
      providerUser: linked,
      emailUser: makeUser({ email: 'staff@example.com' }),
    });
    const service = makeService(
      db,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
    );

    const result = await service.handleSocialCallback(googleDto);

    expect(result.user.id).toBe(linked.id);
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it('user mode creates an account when no link or email matched', async () => {
    const supabase = makeSocialSupabase(makeSocialUser());
    const created = makeUser({
      email: 'staff@example.com',
      // A new social row is stamped verified from the provider's confirmed email.
      emailVerifiedAt: new Date(),
    });
    const db = makeSocialDb({
      providerUser: null,
      emailUser: null,
      createdUser: created,
    });
    const service = makeService(
      db,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
    );

    const result = await service.handleSocialCallback(googleDto);

    expect(result.user.id).toBe(created.id);
    // One insert for the user, one for the provider link.
    expect(db.insert).toHaveBeenCalledTimes(2);
  });
});

describe('AuthService linked providers', () => {
  const socialUser = {
    id: 'supabase-user-id',
    email: 'user@example.com',
    email_confirmed_at: '2026-01-01T00:00:00Z',
    identities: [{ provider: 'google' }],
    app_metadata: { provider: 'google' },
  };

  function supabaseFor(user: Record<string, unknown> | null) {
    return makeSupabase({
      getUser: jest.fn().mockResolvedValue({ data: { user }, error: null }),
      signInWithOAuth: jest.fn(),
    });
  }

  function makeLinkDb(
    opts: {
      linkedTo?: UserRow | null;
      existing?: { id: string; providerAccountId: string | null } | null;
    } = {},
  ) {
    let selectCall = 0;
    const select = jest.fn(() => {
      selectCall += 1;
      const call = selectCall;
      const chain: Record<string, jest.Mock> = {};
      chain.from = jest.fn(() => chain);
      chain.innerJoin = jest.fn(() => chain);
      chain.where = jest.fn(() => chain);
      chain.limit = jest.fn(() =>
        Promise.resolve(
          call === 1
            ? opts.linkedTo
              ? [{ user: opts.linkedTo }]
              : []
            : opts.existing
              ? [opts.existing]
              : [],
        ),
      );
      return chain;
    });

    const insert = jest.fn(() => ({
      values: jest.fn().mockResolvedValue(undefined),
    }));
    const update = jest.fn(() => ({
      set: jest.fn(() => ({
        where: jest.fn().mockResolvedValue(undefined),
      })),
    }));

    return {
      select,
      insert,
      update,
      delete: jest.fn(),
      transaction: jest.fn(),
    };
  }

  function makeUnlinkDb(
    opts: {
      user?: UserRow | null;
      providers?: { provider: string; providerAccountId: string | null }[];
    } = {},
  ) {
    let selectCall = 0;
    const tx = {
      select: jest.fn(() => {
        selectCall += 1;
        const call = selectCall;
        const chain: Record<string, jest.Mock> = {};
        chain.from = jest.fn(() => chain);
        chain.where = jest.fn(() => {
          const thenable = Promise.resolve(
            call === 1
              ? opts.user
                ? [opts.user]
                : []
              : (opts.providers ?? []),
          ) as unknown as Promise<unknown[]> & { for: jest.Mock };
          thenable.for = jest.fn(() =>
            Promise.resolve(opts.user ? [opts.user] : []),
          );
          return thenable;
        });
        return chain;
      }),
      delete: jest.fn(() => ({
        where: jest.fn().mockResolvedValue(undefined),
      })),
    };

    const db = {
      select: jest.fn(),
      insert: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      transaction: jest.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
    };
    return { db, tx };
  }

  const linkDto = { provider: 'google' as const, accessToken: 'x'.repeat(30) };

  it('links a new provider identity to the current user', async () => {
    const db = makeLinkDb();
    const service = makeService(
      db as never,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabaseFor(socialUser),
    );

    const result = await service.linkSocialProvider('user-uuid', linkDto);

    expect(result).toEqual({
      provider: 'google',
      providerAccountId: 'supabase-user-id',
      linked: true,
    });
    expect(db.insert).toHaveBeenCalledTimes(1);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('refuses an identity already linked to another user', async () => {
    const db = makeLinkDb({ linkedTo: makeUser({ id: 'other-user' }) });
    const service = makeService(
      db as never,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabaseFor(socialUser),
    );

    await expect(
      service.linkSocialProvider('user-uuid', linkDto),
    ).rejects.toThrow('already connected to another user');
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('refuses a different account for the same provider', async () => {
    const db = makeLinkDb({
      existing: { id: 'row-1', providerAccountId: 'another-account' },
    });
    const service = makeService(
      db as never,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabaseFor(socialUser),
    );

    await expect(
      service.linkSocialProvider('user-uuid', linkDto),
    ).rejects.toThrow('A different account for this provider');
  });

  it('is idempotent when the identity already belongs to the user', async () => {
    const db = makeLinkDb({
      linkedTo: makeUser({ id: 'user-uuid' }),
      existing: { id: 'row-1', providerAccountId: 'supabase-user-id' },
    });
    const service = makeService(
      db as never,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabaseFor(socialUser),
    );

    const result = await service.linkSocialProvider('user-uuid', linkDto);

    expect(result.linked).toBe(true);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('fills the account id on a legacy row with none', async () => {
    const db = makeLinkDb({
      existing: { id: 'row-1', providerAccountId: null },
    });
    const service = makeService(
      db as never,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabaseFor(socialUser),
    );

    await service.linkSocialProvider('user-uuid', linkDto);

    expect(db.update).toHaveBeenCalledTimes(1);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('rejects an invalid provider token', async () => {
    const supabase = makeSupabase({
      getUser: jest.fn().mockResolvedValue({ data: { user: null }, error: {} }),
      signInWithOAuth: jest.fn(),
    });
    const service = makeService(
      makeLinkDb() as never,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
    );

    await expect(
      service.linkSocialProvider('user-uuid', linkDto),
    ).rejects.toThrow('Invalid social access token');
  });

  it('rejects a token belonging to another provider', async () => {
    const supabase = supabaseFor({
      ...socialUser,
      identities: [{ provider: 'facebook' }],
      app_metadata: { provider: 'facebook' },
    });
    const service = makeService(
      makeLinkDb() as never,
      makeJwtService(),
      makeConfigService(),
      undefined,
      supabase,
    );

    await expect(
      service.linkSocialProvider('user-uuid', linkDto),
    ).rejects.toThrow('SOCIAL_PROVIDER_MISMATCH');
  });

  it('unlinks a provider when the account has another way in', async () => {
    const { db } = makeUnlinkDb({
      user: makeUser(),
      providers: [{ provider: 'google', providerAccountId: 'a' }],
    });
    const service = makeService(
      db as never,
      makeJwtService(),
      makeConfigService(),
    );

    const result = await service.unlinkSocialProvider('user-uuid', 'google');

    expect(result).toEqual({ provider: 'google', unlinked: true });
  });

  it('refuses to remove the account last way in', async () => {
    const { db } = makeUnlinkDb({
      user: makeUser({
        username: null,
        passwordHash: null,
        primaryPhone: null,
      }),
      providers: [{ provider: 'google', providerAccountId: 'a' }],
    });
    const service = makeService(
      db as never,
      makeJwtService(),
      makeConfigService(),
    );

    await expect(
      service.unlinkSocialProvider('user-uuid', 'google'),
    ).rejects.toThrow('only way to sign in');
  });

  it('counts a phone as a fallback login method', async () => {
    const { db } = makeUnlinkDb({
      user: makeUser({
        username: null,
        passwordHash: null,
        primaryPhone: '+85512345678',
      }),
      providers: [{ provider: 'google', providerAccountId: 'a' }],
    });
    const service = makeService(
      db as never,
      makeJwtService(),
      makeConfigService(),
    );

    const result = await service.unlinkSocialProvider('user-uuid', 'google');

    expect(result.unlinked).toBe(true);
  });

  it('counts another linked provider as a fallback', async () => {
    const { db } = makeUnlinkDb({
      user: makeUser({
        username: null,
        passwordHash: null,
        primaryPhone: null,
      }),
      providers: [
        { provider: 'google', providerAccountId: 'a' },
        { provider: 'telegram', providerAccountId: 'b' },
      ],
    });
    const service = makeService(
      db as never,
      makeJwtService(),
      makeConfigService(),
    );

    const result = await service.unlinkSocialProvider('user-uuid', 'google');

    expect(result.unlinked).toBe(true);
  });

  it('is a no-op for a provider that is not linked', async () => {
    const { db } = makeUnlinkDb({
      user: makeUser(),
      providers: [{ provider: 'telegram', providerAccountId: 'b' }],
    });
    const service = makeService(
      db as never,
      makeJwtService(),
      makeConfigService(),
    );

    const result = await service.unlinkSocialProvider('user-uuid', 'google');

    expect(result).toEqual({ provider: 'google', unlinked: false });
  });

  it('rejects a provider outside the allow-list', async () => {
    const { db } = makeUnlinkDb();
    const service = makeService(
      db as never,
      makeJwtService(),
      makeConfigService(),
    );

    await expect(
      service.unlinkSocialProvider('user-uuid', 'github'),
    ).rejects.toThrow('Unsupported provider');
  });
});

describe('AuthService password reset', () => {
  const PHONE = '+85512345678';
  const STORED_PHONE_WITHOUT_PLUS = '85512345678';

  function makeResetSupabase() {
    return {
      signInWithOtp: jest.fn().mockResolvedValue({ data: {}, error: null }),
      verifyOtp: jest.fn().mockResolvedValue({
        data: { user: { id: 'dev', phone: PHONE } },
        error: null,
      }),
    };
  }

  function makeResetService(
    db: ReturnType<typeof makeDb>,
    supabase: ReturnType<typeof makeResetSupabase>,
    loginDevices = {
      ...makeLoginDevices(),
      revokeAll: jest.fn().mockResolvedValue({ revoked: 1 }),
    },
    jwt = makeJwtService(),
    notifications = makeNotifications(),
    otp: {
      provider?: 'supabase' | 'plasgate';
      service?: ReturnType<typeof makeOtpService>;
      sender?: ReturnType<typeof makeOtpSender>;
    } = {},
  ) {
    return new AuthService(
      db as never,
      jwt as never,
      makeConfigService(
        otp.provider ? { 'otp.provider': otp.provider } : {},
      ) as never,
      supabase as never,
      loginDevices as never,
      (otp.service ?? makeOtpService()) as never,
      (otp.sender ?? makeOtpSender()) as never,
      notifications as never,
      makeLockout() as never,
    );
  }

  /**
   * resolveResetTarget runs one user lookup, then isPhoneBanned runs one ban
   * lookup — answer them in that order.
   */
  function mockLookups(
    db: ReturnType<typeof makeDb>,
    users: UserRow[],
    banned: { id: string }[] = [],
  ) {
    let call = 0;
    db.select.mockImplementation(() => {
      call++;
      const rows = call === 1 ? users : banned;
      return {
        from: () => ({
          where: () => ({ limit: () => Promise.resolve(rows) }),
        }),
      };
    });
  }

  function mockTransaction(
    db: ReturnType<typeof makeDb>,
    returnedRows: { id: string }[],
    tokensValidAfter: Date | null = null,
  ) {
    const capture: { set?: Record<string, unknown>; where?: unknown } = {};
    const tx = {
      select: jest.fn(() => ({
        from: () => ({
          where: () => ({
            limit: () => Promise.resolve([{ tokensValidAfter }]),
          }),
        }),
      })),
      update: jest.fn(() => ({
        set: (values: Record<string, unknown>) => {
          capture.set = values;
          return {
            where: (where: unknown) => {
              capture.where = where;
              return { returning: () => Promise.resolve(returnedRows) };
            },
          };
        },
      })),
    };
    const transaction = jest.fn((cb: (t: typeof tx) => unknown) => cb(tx));
    Object.assign(db, { transaction });
    return { capture, transaction };
  }

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('requestPasswordReset', () => {
    it('answers identically for an unknown identifier and sends nothing', async () => {
      const db = makeDb();
      mockLookups(db, []);
      const supabase = makeResetSupabase();
      const service = makeResetService(db, supabase);

      await expect(
        service.requestPasswordReset({ identifier: 'ghost' }),
      ).resolves.toEqual({ otpSent: true });
      expect(supabase.signInWithOtp).not.toHaveBeenCalled();
    });

    it('sends to the normalized E.164 phone of the resolved account', async () => {
      const db = makeDb();
      mockLookups(db, [
        makeUser({
          username: 'sokdara',
          primaryPhone: STORED_PHONE_WITHOUT_PLUS,
        }),
      ]);
      const supabase = makeResetSupabase();
      const service = makeResetService(db, supabase);

      await service.requestPasswordReset({ identifier: 'SokDara' });

      expect(supabase.signInWithOtp).toHaveBeenCalledWith(PHONE, {
        devBypass: false,
      });
    });

    it('sends nothing for a suspended account but still answers success', async () => {
      const db = makeDb();
      mockLookups(db, [makeUser({ status: 'suspended', primaryPhone: PHONE })]);
      const supabase = makeResetSupabase();
      const service = makeResetService(db, supabase);

      await expect(
        service.requestPasswordReset({ identifier: 'sokdara' }),
      ).resolves.toEqual({ otpSent: true });
      expect(supabase.signInWithOtp).not.toHaveBeenCalled();
    });

    it('sends nothing for an account with no phone', async () => {
      const db = makeDb();
      mockLookups(db, [makeUser({ primaryPhone: null })]);
      const supabase = makeResetSupabase();
      const service = makeResetService(db, supabase);

      await service.requestPasswordReset({ identifier: 'sokdara' });

      expect(supabase.signInWithOtp).not.toHaveBeenCalled();
    });

    it('sends nothing for a banned number', async () => {
      const db = makeDb();
      mockLookups(db, [makeUser({ primaryPhone: PHONE })], [{ id: 'ban-1' }]);
      const supabase = makeResetSupabase();
      const service = makeResetService(db, supabase);

      await service.requestPasswordReset({ identifier: 'sokdara' });

      expect(supabase.signInWithOtp).not.toHaveBeenCalled();
    });

    it('still answers success when the SMS provider throws', async () => {
      const db = makeDb();
      mockLookups(db, [makeUser({ primaryPhone: PHONE })]);
      const supabase = makeResetSupabase();
      supabase.signInWithOtp.mockRejectedValue(new Error('SMS is down'));
      const service = makeResetService(db, supabase);

      await expect(
        service.requestPasswordReset({ identifier: 'sokdara' }),
      ).resolves.toEqual({ otpSent: true });
    });
  });

  describe('verifyResetCode', () => {
    it('returns a purpose-tagged reset token after a valid code and does not touch the password', async () => {
      const user = makeUser({ primaryPhone: PHONE });
      const db = makeDb();
      mockLookups(db, [user]);
      const supabase = makeResetSupabase();
      const jwt = makeJwtService();
      const service = makeResetService(db, supabase, undefined, jwt);

      await expect(
        service.verifyResetCode({ identifier: 'sokdara', token: '654321' }),
      ).resolves.toEqual({
        resetToken: 'signed-token',
        account: { username: 'testuser', phone: PHONE, email: null },
      });

      expect(supabase.verifyOtp).toHaveBeenCalledWith(PHONE, '654321', {
        devBypass: false,
      });
      expect(jwt.sign).toHaveBeenCalledWith(
        { sub: user.id, typ: 'password_reset' },
        { expiresIn: 600 },
      );
      expect(bcrypt.hash).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
    });

    it('rejects a bad OTP without minting a token', async () => {
      const db = makeDb();
      mockLookups(db, [makeUser({ primaryPhone: PHONE })]);
      const supabase = makeResetSupabase();
      supabase.verifyOtp.mockResolvedValue({
        data: { user: null },
        error: { message: 'Invalid OTP' },
      });
      const jwt = makeJwtService();
      const service = makeResetService(db, supabase, undefined, jwt);

      await expect(
        service.verifyResetCode({ identifier: 'sokdara', token: '000000' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(jwt.sign).not.toHaveBeenCalled();
    });

    it('answers uniformly for an unknown identifier without burning an OTP', async () => {
      const db = makeDb();
      mockLookups(db, []);
      const supabase = makeResetSupabase();
      const service = makeResetService(db, supabase);

      await expect(
        service.verifyResetCode({ identifier: 'ghost', token: '654321' }),
      ).rejects.toThrow('INVALID_OR_EXPIRED_OTP');

      expect(supabase.verifyOtp).not.toHaveBeenCalled();
    });
  });

  describe('confirmPasswordReset', () => {
    function makeValidJwt(userId = 'user-uuid') {
      const jwt = makeJwtService();
      jwt.verifyAsync.mockResolvedValue({
        sub: userId,
        typ: 'password_reset',
        iat: RESET_IAT_SECONDS,
      });
      return jwt;
    }

    it('stores the new hash, sets the token cutoff and revokes every session', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('new-hash');
      const user = makeUser({ primaryPhone: PHONE });
      const db = makeDb();
      const { capture, transaction } = mockTransaction(db, [{ id: user.id }]);
      const jwt = makeValidJwt(user.id);
      const loginDevices = {
        ...makeLoginDevices(),
        revokeAll: jest.fn().mockResolvedValue({ revoked: 2 }),
      };
      const notifications = makeNotifications();
      const service = makeResetService(
        db,
        makeResetSupabase(),
        loginDevices,
        jwt,
        notifications,
      );

      await expect(
        service.confirmPasswordReset({
          resetToken: 'reset-token',
          newPassword: 'newpass123',
        }),
      ).resolves.toEqual({ reset: true });

      expect(bcrypt.hash).toHaveBeenCalledWith('newpass123', 10);
      expect(capture.set).toMatchObject({
        passwordHash: 'new-hash',
        tokensValidAfter: expect.any(Date) as unknown as Date,
      });
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(loginDevices.revokeAll).toHaveBeenCalledWith(
        user.id,
        expect.anything(),
      );
      expect(notifications.notify).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'security.password_changed' }),
      );
    });

    it('refuses an access-token payload — only a reset proof is accepted', async () => {
      const db = makeDb();
      const jwt = makeJwtService();
      jwt.verifyAsync.mockResolvedValue({ sub: 'user-uuid', role: 'user' });
      const loginDevices = { ...makeLoginDevices(), revokeAll: jest.fn() };
      const service = makeResetService(
        db,
        makeResetSupabase(),
        loginDevices,
        jwt,
      );

      await expect(
        service.confirmPasswordReset({
          resetToken: 'access-token',
          newPassword: 'newpass123',
        }),
      ).rejects.toThrow('INVALID_RESET_TOKEN');

      expect(bcrypt.hash).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
      expect(loginDevices.revokeAll).not.toHaveBeenCalled();
    });

    it('refuses an expired or tampered token', async () => {
      const db = makeDb();
      const jwt = makeJwtService();
      jwt.verifyAsync.mockRejectedValue(new Error('jwt expired'));
      const service = makeResetService(db, makeResetSupabase(), undefined, jwt);

      await expect(
        service.confirmPasswordReset({
          resetToken: 'stale-token',
          newPassword: 'newpass123',
        }),
      ).rejects.toThrow('INVALID_RESET_TOKEN');

      expect(bcrypt.hash).not.toHaveBeenCalled();
    });

    it('refuses a zero-row update (concurrent delete) instead of reporting success', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('new-hash');
      const db = makeDb();
      mockTransaction(db, []);
      const jwt = makeValidJwt();
      const loginDevices = { ...makeLoginDevices(), revokeAll: jest.fn() };
      const service = makeResetService(
        db,
        makeResetSupabase(),
        loginDevices,
        jwt,
      );

      await expect(
        service.confirmPasswordReset({
          resetToken: 'reset-token',
          newPassword: 'newpass123',
        }),
      ).rejects.toThrow('INVALID_RESET_TOKEN');

      expect(loginDevices.revokeAll).not.toHaveBeenCalled();
    });

    it('refuses a proof that a later password change already spent', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('new-hash');
      const db = makeDb();
      mockTransaction(
        db,
        [{ id: 'user-uuid' }],
        new Date((RESET_IAT_SECONDS + 1) * 1000),
      );
      const loginDevices = { ...makeLoginDevices(), revokeAll: jest.fn() };
      const service = makeResetService(
        db,
        makeResetSupabase(),
        loginDevices,
        makeValidJwt(),
      );

      await expect(
        service.confirmPasswordReset({
          resetToken: 'reset-token',
          newPassword: 'newpass123',
        }),
      ).rejects.toThrow('INVALID_RESET_TOKEN');

      expect(loginDevices.revokeAll).not.toHaveBeenCalled();
    });

    it('accepts a proof minted after the last password change', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('new-hash');
      const db = makeDb();
      const { capture } = mockTransaction(
        db,
        [{ id: 'user-uuid' }],
        new Date((RESET_IAT_SECONDS - 60) * 1000),
      );
      const service = makeResetService(
        db,
        makeResetSupabase(),
        undefined,
        makeValidJwt(),
      );

      await expect(
        service.confirmPasswordReset({
          resetToken: 'reset-token',
          newPassword: 'newpass123',
        }),
      ).resolves.toEqual({ reset: true });

      // The pre-read alone is not the guarantee: the UPDATE must carry the same
      // bound so a concurrent second confirm loses at the database.
      const { sql } = compileWhere(capture.where);
      expect(sql).toContain('tokens_valid_after');
      // Pin the `is null` ARM, not just any `is null` (deleted_at has one too):
      // without it a first-time reset compares NULL and would 401 for everyone.
      expect(sql).toMatch(/tokens_valid_after" is null/);
      expect(sql).toMatch(/<=/);
    });

    it('refuses a proof with no issued-at claim', async () => {
      const db = makeDb();
      const jwt = makeJwtService();
      jwt.verifyAsync.mockResolvedValue({
        sub: 'user-uuid',
        typ: 'password_reset',
      });
      const service = makeResetService(db, makeResetSupabase(), undefined, jwt);

      await expect(
        service.confirmPasswordReset({
          resetToken: 'reset-token',
          newPassword: 'newpass123',
        }),
      ).rejects.toThrow('INVALID_RESET_TOKEN');

      expect(bcrypt.hash).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
    });
  });

  describe('plasgate provider', () => {
    function providerReset() {
      const supabase = makeResetSupabase();
      const otpService = makeOtpService();
      const otpSender = makeOtpSender();
      return { supabase, otpService, otpSender };
    }

    it('issues and sends a password_reset code for a resolved account', async () => {
      const db = makeDb();
      mockLookups(db, [
        makeUser({
          username: 'sokdara',
          primaryPhone: STORED_PHONE_WITHOUT_PLUS,
        }),
      ]);
      const { supabase, otpService, otpSender } = providerReset();
      const service = makeResetService(
        db,
        supabase,
        undefined,
        makeJwtService(),
        makeNotifications(),
        { provider: 'plasgate', service: otpService, sender: otpSender },
      );

      await expect(
        service.requestPasswordReset({ identifier: 'SokDara' }, '1.2.3.4'),
      ).resolves.toEqual({ otpSent: true });

      expect(otpSender.issueAndSendDetached).toHaveBeenCalledWith(
        PHONE,
        'password_reset',
        '1.2.3.4',
        { devBypass: false },
      );
      expect(supabase.signInWithOtp).not.toHaveBeenCalled();
    });

    it('answers identically for an unknown identifier and never touches the OTP path', async () => {
      const db = makeDb();
      mockLookups(db, []);
      const { supabase, otpService, otpSender } = providerReset();
      const service = makeResetService(
        db,
        supabase,
        undefined,
        makeJwtService(),
        makeNotifications(),
        { provider: 'plasgate', service: otpService, sender: otpSender },
      );

      await expect(
        service.requestPasswordReset({ identifier: 'ghost' }),
      ).resolves.toEqual({ otpSent: true });

      expect(otpSender.issueAndSendDetached).not.toHaveBeenCalled();
      expect(supabase.signInWithOtp).not.toHaveBeenCalled();
    });

    it('swallows a limiter/provider failure so the answer cannot reveal the account', async () => {
      const db = makeDb();
      mockLookups(db, [makeUser({ primaryPhone: PHONE })]);
      const { supabase, otpService, otpSender } = providerReset();
      otpSender.issueAndSendDetached.mockRejectedValue(
        new Error('limiter down'),
      );
      const service = makeResetService(
        db,
        supabase,
        undefined,
        makeJwtService(),
        makeNotifications(),
        { provider: 'plasgate', service: otpService, sender: otpSender },
      );

      await expect(
        service.requestPasswordReset({ identifier: 'sokdara' }),
      ).resolves.toEqual({ otpSent: true });
    });

    it('answers the same 503 for known and unknown identifiers when the sender is unconfigured', async () => {
      const { supabase, otpService, otpSender } = providerReset();
      otpSender.isConfigured.mockReturnValue(false);

      const knownDb = makeDb();
      mockLookups(knownDb, [makeUser({ primaryPhone: PHONE })]);
      const known = makeResetService(
        knownDb,
        supabase,
        undefined,
        makeJwtService(),
        makeNotifications(),
        { provider: 'plasgate', service: otpService, sender: otpSender },
      );

      const unknownDb = makeDb();
      mockLookups(unknownDb, []);
      const unknown = makeResetService(
        unknownDb,
        supabase,
        undefined,
        makeJwtService(),
        makeNotifications(),
        { provider: 'plasgate', service: otpService, sender: otpSender },
      );

      const settle = async (service: ReturnType<typeof makeResetService>) => {
        try {
          await service.requestPasswordReset({ identifier: 'sokdara' });
          return null;
        } catch (err) {
          return err as ServiceUnavailableException;
        }
      };

      const knownResult = await settle(known);
      const unknownResult = await settle(unknown);

      expect(knownResult).toBeInstanceOf(ServiceUnavailableException);
      expect(knownResult?.getStatus()).toBe(503);
      expect(knownResult?.getResponse()).toEqual(unknownResult?.getResponse());
      expect(otpSender.issueAndSendDetached).not.toHaveBeenCalled();
      expect(supabase.signInWithOtp).not.toHaveBeenCalled();
    });

    it('verifies the code through OtpService and mints the reset proof', async () => {
      const user = makeUser({ primaryPhone: PHONE });
      const db = makeDb();
      mockLookups(db, [user]);
      const { supabase, otpService, otpSender } = providerReset();
      otpService.verify.mockResolvedValue({
        status: 'ok',
        purpose: 'password_reset',
      });
      const jwt = makeJwtService();
      const service = makeResetService(
        db,
        supabase,
        undefined,
        jwt,
        makeNotifications(),
        { provider: 'plasgate', service: otpService, sender: otpSender },
      );

      await expect(
        service.verifyResetCode({ identifier: 'sokdara', token: '654321' }),
      ).resolves.toEqual({
        resetToken: 'signed-token',
        account: { username: 'testuser', phone: PHONE, email: null },
      });

      expect(otpService.verify).toHaveBeenCalledWith(
        PHONE,
        'password_reset',
        '654321',
        { devBypass: false },
      );
      expect(supabase.verifyOtp).not.toHaveBeenCalled();
      expect(jwt.sign).toHaveBeenCalledWith(
        { sub: user.id, typ: 'password_reset' },
        { expiresIn: 600 },
      );
    });

    it('maps every failed code — including exhaustion — to the same 401', async () => {
      const db = makeDb();
      mockLookups(db, [makeUser({ primaryPhone: PHONE })]);
      const { supabase, otpService, otpSender } = providerReset();
      otpService.verify.mockResolvedValue({ status: 'too_many_attempts' });
      const jwt = makeJwtService();
      const service = makeResetService(
        db,
        supabase,
        undefined,
        jwt,
        makeNotifications(),
        { provider: 'plasgate', service: otpService, sender: otpSender },
      );

      await expect(
        service.verifyResetCode({ identifier: 'sokdara', token: '000000' }),
      ).rejects.toThrow('INVALID_OR_EXPIRED_OTP');

      expect(jwt.sign).not.toHaveBeenCalled();
      expect(supabase.verifyOtp).not.toHaveBeenCalled();
    });
  });
});

describe('AuthService phone OTP (provider switch)', () => {
  const PHONE = '+85512345678';

  function selects(
    db: ReturnType<typeof makeDb>,
    rowsFor: (n: number) => UserRow[],
  ) {
    let n = 0;
    db.select.mockImplementation(() => {
      n++;
      const rows = rowsFor(n);
      return {
        from: () => ({
          where: () => ({ limit: () => Promise.resolve(rows) }),
        }),
      };
    });
  }

  function build(
    provider: 'plasgate' | 'supabase',
    lockout: LoginLockoutService = makeLockout(),
  ) {
    const db = makeDb();
    const otpService = makeOtpService();
    const otpSender = makeOtpSender();
    const supabase = {
      verifyOtp: jest.fn().mockResolvedValue({
        data: { user: { id: 'sb', phone: PHONE } },
        error: null,
      }),
      signInWithOtp: jest.fn().mockResolvedValue({ data: {}, error: null }),
    };
    const service = new AuthService(
      db as never,
      { sign: jest.fn().mockReturnValue('signed-token') } as never,
      makeConfigService({ 'otp.provider': provider }) as never,
      supabase as never,
      makeLoginDevices() as never,
      otpService as never,
      otpSender as never,
      { notify: jest.fn() } as never,
      lockout as never,
    );
    return { db, service, otpService, otpSender, supabase };
  }

  function mockInsert(db: ReturnType<typeof makeDb>, row: UserRow) {
    db.insert.mockImplementation(() => ({
      values: () => ({
        onConflictDoUpdate: () => ({ returning: () => Promise.resolve([row]) }),
        onConflictDoNothing: () => Promise.resolve(),
      }),
    }));
  }

  function captureUpdates(db: ReturnType<typeof makeDb>) {
    const sets: Record<string, unknown>[] = [];
    db.update.mockImplementation(() => ({
      set: (v: Record<string, unknown>) => {
        sets.push(v);
        return {
          where: () => {
            const p = Promise.resolve([]) as Promise<unknown[]> & {
              returning?: () => Promise<UserRow[]>;
            };
            p.returning = () =>
              Promise.resolve([makeUser({ primaryPhone: PHONE })]);
            return p;
          },
        };
      },
    }));
    return sets;
  }

  function bannedDb(db: ReturnType<typeof makeDb>) {
    db.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({ limit: () => Promise.resolve([{ id: 'ban' }]) }),
      }),
    }));
  }

  afterEach(() => jest.clearAllMocks());

  describe('plasgate: sending', () => {
    it('register issues+sends and returns retryAfterSeconds (with client ip)', async () => {
      const { db, service, otpSender, supabase } = build('plasgate');
      selects(db, () => []);
      otpSender.issueAndSend.mockResolvedValue({
        status: 'sent',
        retryAfterSeconds: 300,
      });

      await expect(
        service.registerWithPhone(
          { phone: PHONE, password: 'x' } as never,
          '1.2.3.4',
        ),
      ).resolves.toEqual({ otpSent: true, retryAfterSeconds: 300 });
      expect(otpSender.issueAndSend).toHaveBeenCalledWith(
        PHONE,
        'register',
        '1.2.3.4',
      );
      expect(supabase.signInWithOtp).not.toHaveBeenCalled();
    });

    it('cooldown -> 429 OTP_COOLDOWN with retryAfterSeconds', async () => {
      const { db, service, otpSender } = build('plasgate');
      selects(db, () => []);
      otpSender.issueAndSend.mockResolvedValue({
        status: 'cooldown',
        retryAfterSeconds: 42,
      });

      const err = await service
        .registerWithPhone({ phone: PHONE, password: 'x' } as never)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HttpException);
      const http = err as HttpException;
      expect(http.getStatus()).toBe(429);
      expect(http.getResponse()).toMatchObject({
        code: 'OTP_COOLDOWN',
        retryAfterSeconds: 42,
      });
      expect(otpSender.issueAndSend).toHaveBeenCalledTimes(1);
    });

    it('daily cap -> 429 OTP_DAILY_CAP', async () => {
      const { db, service, otpSender } = build('plasgate');
      selects(db, () => []);
      otpSender.issueAndSend.mockResolvedValue({ status: 'daily_cap' });
      const err = (await service
        .requestPhoneOtp(PHONE)
        .catch((e: unknown) => e)) as HttpException;
      expect(err.getStatus()).toBe(429);
      expect(err.getResponse()).toMatchObject({ code: 'OTP_DAILY_CAP' });
    });

    it.each(['provider_rejected', 'unavailable'])(
      '%s -> 503 OTP_SEND_FAILED without provider text',
      async (status) => {
        const { db, service, otpSender } = build('plasgate');
        selects(db, () => []);
        otpSender.issueAndSend.mockResolvedValue({ status });
        const err = await service
          .registerWithPhone({ phone: PHONE, password: 'x' } as never)
          .catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ServiceUnavailableException);
        expect((err as HttpException).getResponse()).toMatchObject({
          code: 'OTP_SEND_FAILED',
        });
      },
    );

    it('banned number gets no SMS and no code', async () => {
      const { db, service, otpSender } = build('plasgate');
      bannedDb(db);
      await expect(
        service.registerWithPhone({ phone: PHONE, password: 'x' } as never),
      ).rejects.toBeDefined();
      expect(otpSender.issueAndSend).not.toHaveBeenCalled();
    });

    it('refuses a number that already has an account, without sending an SMS', async () => {
      const { db, service, otpSender } = build('plasgate');
      // 1: ban lookup (none), 2: the active owner of the number
      selects(db, (n) =>
        n === 2 ? [makeUser({ primaryPhone: PHONE, passwordHash: 'h' })] : [],
      );

      const err = (await service
        .registerWithPhone({ phone: PHONE, password: 'x' } as never)
        .catch((e: unknown) => e)) as HttpException;
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getStatus()).toBe(409);
      expect(err.getResponse()).toMatchObject({
        code: 'PHONE_ALREADY_REGISTERED',
      });
      expect(otpSender.issueAndSend).not.toHaveBeenCalled();
    });

    it('refuses a number a soft-deleted account still holds (login revives it)', async () => {
      const { db, service, otpSender } = build('plasgate');
      // 1: ban lookup, 2: active owner (none), 3: recovery-window lookup
      selects(db, (n) =>
        n === 3
          ? [
              makeUser({
                primaryPhone: PHONE,
                deletedAt: new Date(),
                status: 'deleted',
              }),
            ]
          : [],
      );

      const err = (await service
        .registerWithPhone({ phone: PHONE, password: 'x' } as never)
        .catch((e: unknown) => e)) as HttpException;
      expect(err.getResponse()).toMatchObject({
        code: 'PHONE_ALREADY_REGISTERED',
      });
      expect(otpSender.issueAndSend).not.toHaveBeenCalled();
    });

    it('refuses a number verified on another account (user_phones)', async () => {
      const { db, service, otpSender } = build('plasgate');
      // 1: ban, 2: active primary owner (none), 3: recovery window (none),
      // 4: the phone linked to some account as a secondary number
      selects(db, (n) => (n === 4 ? [makeUser({ id: 'other' })] : []));

      const err = (await service
        .registerWithPhone({ phone: PHONE, password: 'x' } as never)
        .catch((e: unknown) => e)) as HttpException;
      expect(err.getResponse()).toMatchObject({
        code: 'PHONE_ALREADY_REGISTERED',
      });
      expect(otpSender.issueAndSend).not.toHaveBeenCalled();
    });

    it('lets a bare legacy account register — completion is its only way in', async () => {
      const { db, service, otpSender } = build('plasgate');
      // 1: ban lookup (none), 2: the active row — password-less, so the guard
      // must fall through instead of closing the account's only entry point.
      selects(db, (n) =>
        n === 2 ? [makeUser({ primaryPhone: PHONE, passwordHash: null })] : [],
      );
      otpSender.issueAndSend.mockResolvedValue({
        status: 'sent',
        retryAfterSeconds: 300,
      });

      await expect(
        service.registerWithPhone({ phone: PHONE, password: 'x' } as never),
      ).resolves.toMatchObject({ otpSent: true });
      expect(otpSender.issueAndSend).toHaveBeenCalledWith(
        PHONE,
        'register',
        undefined,
      );
    });

    it('resend infers login for an active account and register otherwise', async () => {
      const a = build('plasgate');
      // 1: ban lookup (none), 2: active user lookup (found)
      selects(a.db, (n) =>
        n === 2 ? [makeUser({ primaryPhone: PHONE })] : [],
      );
      a.otpSender.issueAndSend.mockResolvedValue({
        status: 'sent',
        retryAfterSeconds: 300,
      });
      await a.service.requestPhoneOtp(PHONE, 'ip');
      expect(a.otpSender.issueAndSend).toHaveBeenCalledWith(
        PHONE,
        'login',
        'ip',
      );

      const b = build('plasgate');
      selects(b.db, () => []);
      b.otpSender.issueAndSend.mockResolvedValue({
        status: 'sent',
        retryAfterSeconds: 300,
      });
      await b.service.requestPhoneOtp(PHONE, 'ip');
      expect(b.otpSender.issueAndSend).toHaveBeenCalledWith(
        PHONE,
        'register',
        'ip',
      );
    });

    it('login OTP: wrong password sends nothing; right password sends a login code', async () => {
      const user = makeUser({ primaryPhone: PHONE, passwordHash: 'h' });
      const bad = build('plasgate');
      selects(bad.db, () => [user]);
      (bcrypt.compare as jest.Mock).mockResolvedValueOnce(false);
      await expect(
        bad.service.requestLoginOtp({ phone: PHONE, password: 'no' } as never),
      ).rejects.toThrow('INVALID_CREDENTIALS');
      expect(bad.otpSender.issueAndSend).not.toHaveBeenCalled();

      const good = build('plasgate');
      selects(good.db, (n) => (n === 1 ? [user] : []));
      (bcrypt.compare as jest.Mock).mockResolvedValueOnce(true);
      good.otpSender.issueAndSend.mockResolvedValue({
        status: 'sent',
        retryAfterSeconds: 300,
      });
      await expect(
        good.service.requestLoginOtp(
          { phone: PHONE, password: 'ok' } as never,
          'ip',
        ),
      ).resolves.toEqual({ otpSent: true, retryAfterSeconds: 300 });
      expect(good.otpSender.issueAndSend).toHaveBeenCalledWith(
        PHONE,
        'login',
        'ip',
      );
    });
  });

  describe('plasgate: verify', () => {
    it('right code creates the account and stamps phoneVerifiedAt', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed');
      const { db, service, otpService, supabase } = build('plasgate');
      selects(db, () => []);
      mockInsert(db, makeUser({ primaryPhone: PHONE }));
      const sets = captureUpdates(db);
      otpService.verify.mockResolvedValue({
        status: 'ok',
        purpose: 'register',
      });

      const res = await service.verifyPhoneOtp({
        phone: PHONE,
        token: '123456',
        password: 'password123',
      });

      expect(res.accessToken).toBe('signed-token');
      expect(otpService.verify).toHaveBeenCalledWith(
        PHONE,
        ['register', 'login'],
        '123456',
      );
      expect(supabase.verifyOtp).not.toHaveBeenCalled();
      expect(sets).toContainEqual({
        phoneVerifiedAt: expect.any(Date) as unknown as Date,
      });
    });

    it.each(['invalid', 'expired', 'too_many_attempts'])(
      '%s code -> 401 Invalid or expired OTP, no distinct body (enumeration)',
      async (status) => {
        const { db, service, otpService } = build('plasgate');
        selects(db, () => []);
        otpService.verify.mockResolvedValue({ status });
        await expect(
          service.verifyPhoneOtp({
            phone: PHONE,
            token: '000000',
            password: 'password123',
          }),
        ).rejects.toThrow(new UnauthorizedException('Invalid or expired OTP'));
        expect(db.insert).not.toHaveBeenCalled();
      },
    );

    it('wrong password answers the same refusal and never calls OtpService.verify (no attempt burnt)', async () => {
      const { db, service, otpService } = build('plasgate');
      selects(db, (n) =>
        n === 2 ? [makeUser({ primaryPhone: PHONE, passwordHash: 'h' })] : [],
      );
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);
      await expect(
        service.verifyPhoneOtp({
          phone: PHONE,
          token: '123456',
          password: 'bad',
        }),
      ).rejects.toThrow(new UnauthorizedException('Invalid or expired OTP'));
      expect(otpService.verify).not.toHaveBeenCalled();
    });

    it('banned number never reaches OtpService.verify', async () => {
      const { db, service, otpService } = build('plasgate');
      bannedDb(db);
      await expect(
        service.verifyPhoneOtp({
          phone: PHONE,
          token: '123456',
          password: 'password123',
        }),
      ).rejects.toBeDefined();
      expect(otpService.verify).not.toHaveBeenCalled();
    });

    it('register mode refuses an existing account instead of logging into it', async () => {
      const { db, service, otpService } = build('plasgate');
      // 1: ban lookup (none), 2: the active owner of the number
      selects(db, (n) =>
        n === 2 ? [makeUser({ primaryPhone: PHONE, passwordHash: 'h' })] : [],
      );

      const err = (await service
        .verifyPhoneOtp({
          phone: PHONE,
          token: '123456',
          password: 'password123',
          mode: 'register',
        })
        .catch((e: unknown) => e)) as HttpException;
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getStatus()).toBe(409);
      expect(err.getResponse()).toMatchObject({
        code: 'PHONE_ALREADY_REGISTERED',
      });
      // Nothing spent, and no tokens for somebody else's account.
      expect(otpService.verify).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
      expect(bcrypt.compare).not.toHaveBeenCalled();
    });

    it('register mode still completes a bare account', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed');
      const bare = makeUser({
        primaryPhone: PHONE,
        passwordHash: null,
        username: null,
      });
      const { db, service, otpService } = build('plasgate');
      // 1: ban, 2: the guard's owner lookup, 3: the existing-user lookup
      selects(db, (n) => (n === 2 || n === 3 ? [bare] : []));
      const sets = captureUpdates(db);
      otpService.verify.mockResolvedValue({ status: 'ok', purpose: 'login' });

      await service.verifyPhoneOtp({
        phone: PHONE,
        token: '123456',
        password: 'password123',
        mode: 'register',
      });

      expect(sets[0]).toMatchObject({ passwordHash: 'hashed' });
      expect(db.insert).not.toHaveBeenCalled();
    });

    it('revives a deleted account after a valid code', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      const recoverable = makeUser({
        primaryPhone: PHONE,
        deletedAt: new Date(),
        status: 'deleted',
      });
      const { db, service, otpService } = build('plasgate');
      selects(db, (n) => (n <= 2 ? [] : [recoverable]));
      const sets = captureUpdates(db);
      otpService.verify.mockResolvedValue({ status: 'ok', purpose: 'login' });
      const res = await service.verifyPhoneOtp({
        phone: PHONE,
        token: '123456',
        password: 'password123',
      });
      expect(res.accessToken).toBe('signed-token');
      expect(sets).toContainEqual({ status: 'active', deletedAt: null });
      expect(db.insert).not.toHaveBeenCalled();
    });

    it('completes a bare account in place after a valid code', async () => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed');
      const { db, service, otpService } = build('plasgate');
      selects(db, (n) =>
        n === 2
          ? [
              makeUser({
                primaryPhone: PHONE,
                passwordHash: null,
                username: null,
              }),
            ]
          : [],
      );
      const sets = captureUpdates(db);
      otpService.verify.mockResolvedValue({ status: 'ok', purpose: 'login' });
      await service.verifyPhoneOtp({
        phone: PHONE,
        token: '123456',
        password: 'password123',
      });
      expect(sets[0]).toMatchObject({ passwordHash: 'hashed' });
      expect(db.insert).not.toHaveBeenCalled();
    });

    it('login-OTP end to end: existing user, right password and code', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      const existing = makeUser({ primaryPhone: PHONE, passwordHash: 'h' });
      const { db, service, otpService } = build('plasgate');
      selects(db, (n) => (n === 2 ? [existing] : []));
      mockInsert(db, existing);
      captureUpdates(db);
      otpService.verify.mockResolvedValue({ status: 'ok', purpose: 'login' });
      const res = await service.verifyPhoneOtp({
        phone: PHONE,
        token: '123456',
        password: 'password123',
      });
      expect(res.user.id).toBe(existing.id);
    });

    describe('lockout on a wrong password', () => {
      async function verifyError(
        service: AuthService,
        password: string,
      ): Promise<HttpException> {
        const err = await service
          .verifyPhoneOtp({ phone: PHONE, token: '000000', password })
          .then(
            () => null,
            (e: unknown) => e,
          );
        if (!(err instanceof HttpException)) {
          throw err instanceof Error
            ? err
            : new Error('expected the verify to be refused');
        }
        return err;
      }

      /**
       * Answers by table, not by call count: one verify queries the ban list and
       * then the account, so a test that keeps failing must not have to count
       * selects across attempts.
       */
      function rows(
        db: ReturnType<typeof makeDb>,
        accounts: UserRow[],
        banned = false,
      ) {
        db.select.mockImplementation(() => ({
          from: (table: unknown) => ({
            where: () => ({
              limit: () =>
                Promise.resolve(
                  table === users ? accounts : banned ? [{ id: 'ban' }] : [],
                ),
            }),
          }),
        }));
      }

      const owner = () =>
        makeUser({ primaryPhone: PHONE, passwordHash: '$2b$10$hash' });

      it('locks the phone after five wrong passwords, exactly like the password step', async () => {
        (bcrypt.compare as jest.Mock).mockResolvedValue(false);
        const redis = new FakeLockoutRedis();
        const { db, service, otpService } = build(
          'plasgate',
          makeLockout(redis),
        );
        rows(db, [owner()]);

        for (let attempt = 0; attempt < 5; attempt++) {
          await expect(
            service.verifyPhoneOtp({
              phone: PHONE,
              token: '000000',
              password: 'wrong-pass',
            }),
          ).rejects.toThrow(
            new UnauthorizedException('Invalid or expired OTP'),
          );
        }

        const locked = await verifyError(service, 'wrong-pass');
        expect(locked.getStatus()).toBe(429);
        expect(locked.getResponse()).toMatchObject({
          code: 'ACCOUNT_LOCKED',
          retryAfterSeconds: 60,
        });

        // The lock is enforced before any credential work, so a locked phone
        // can neither keep guessing nor keep burning OTP attempts.
        const compareCalls = (bcrypt.compare as jest.Mock).mock.calls.length;
        const otpCalls = otpService.verify.mock.calls.length;
        await verifyError(service, 'wrong-pass');
        expect((bcrypt.compare as jest.Mock).mock.calls.length).toBe(
          compareCalls,
        );
        expect(otpService.verify.mock.calls.length).toBe(otpCalls);

        // The lock expires on its own, like the password step's.
        redis.advance(60_000);
        expect((await verifyError(service, 'wrong-pass')).getStatus()).toBe(
          401,
        );
      });

      it('answers a wrong password exactly like a rejected code (no password oracle)', async () => {
        // The password is compared BEFORE the code, so a distinct body here
        // would tell a caller holding no valid code whether a password is
        // right. Both failures must be indistinguishable.
        (bcrypt.compare as jest.Mock).mockResolvedValue(false);
        const withAccount = build('plasgate');
        rows(withAccount.db, [owner()]);
        const wrongPassword = await verifyError(
          withAccount.service,
          'wrong-pass',
        );

        (bcrypt.compare as jest.Mock).mockResolvedValue(true);
        const noAccount = build('plasgate');
        rows(noAccount.db, []);
        noAccount.otpService.verify.mockResolvedValue({ status: 'invalid' });
        const rejectedCode = await verifyError(
          noAccount.service,
          'password123',
        );

        expect(wrongPassword.getStatus()).toBe(401);
        expect(wrongPassword.getResponse()).toEqual({
          statusCode: 401,
          message: 'Invalid or expired OTP',
          error: 'Unauthorized',
        });
        expect(wrongPassword.getResponse()).toEqual(rejectedCode.getResponse());
      });

      it('counts an unknown phone the same way, so the 429 is not an existence oracle', async () => {
        (bcrypt.compare as jest.Mock).mockResolvedValue(false);

        const known = build('plasgate');
        rows(known.db, [owner()]);
        const unknown = build('plasgate');
        rows(unknown.db, []);
        unknown.otpService.verify.mockResolvedValue({ status: 'invalid' });

        expect(
          (await verifyError(unknown.service, 'password123')).getResponse(),
        ).toEqual(
          (await verifyError(known.service, 'wrong-pass')).getResponse(),
        );

        for (let attempt = 0; attempt < 5; attempt++) {
          await verifyError(known.service, 'wrong-pass');
          await verifyError(unknown.service, 'password123');
        }

        const knownLocked = await verifyError(known.service, 'wrong-pass');
        const unknownLocked = await verifyError(unknown.service, 'password123');
        expect(knownLocked.getStatus()).toBe(429);
        expect(unknownLocked.getStatus()).toBe(429);
        expect(unknownLocked.getResponse()).toEqual(knownLocked.getResponse());
      });

      it('resets the counter after a successful verify', async () => {
        const user = owner();
        const { db, service, otpService } = build('plasgate');
        rows(db, [user]);
        captureUpdates(db);
        mockInsert(db, user);

        (bcrypt.compare as jest.Mock).mockResolvedValue(false);
        for (let attempt = 0; attempt < 4; attempt++) {
          await verifyError(service, 'wrong-pass');
        }

        (bcrypt.compare as jest.Mock).mockResolvedValue(true);
        otpService.verify.mockResolvedValue({ status: 'ok', purpose: 'login' });
        await service.verifyPhoneOtp({
          phone: PHONE,
          token: '123456',
          password: 'password123',
        });

        // Four fresh failures are still short of the tier: the earlier four
        // were cleared by the successful verify, not carried over.
        (bcrypt.compare as jest.Mock).mockResolvedValue(false);
        for (let attempt = 0; attempt < 4; attempt++) {
          expect((await verifyError(service, 'wrong-pass')).getStatus()).toBe(
            401,
          );
        }
      });
    });
  });

  describe('supabase provider', () => {
    it('never touches OtpService / OtpSmsSender', async () => {
      const { db, service, otpService, otpSender, supabase } =
        build('supabase');
      selects(db, () => []);
      mockInsert(db, makeUser({ primaryPhone: PHONE }));
      captureUpdates(db);
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed');

      await expect(
        service.registerWithPhone({ phone: PHONE, password: 'x' } as never),
      ).resolves.toEqual({ otpSent: true });
      await expect(service.requestPhoneOtp(PHONE)).resolves.toEqual({
        otpSent: true,
      });
      await service.verifyPhoneOtp({
        phone: PHONE,
        token: '123456',
        password: 'password123',
      });

      expect(supabase.signInWithOtp).toHaveBeenCalledTimes(2);
      expect(supabase.verifyOtp).toHaveBeenCalledTimes(1);
      expect(otpSender.issueAndSend).not.toHaveBeenCalled();
      expect(otpService.verify).not.toHaveBeenCalled();
    });
  });
});
