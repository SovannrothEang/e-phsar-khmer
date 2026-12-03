import { parseFrontendOrigins, validate } from './config.validation';

const requiredEnvironment = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  DATABASE_URL: 'postgres://user:password@localhost:5432/app',
  JWT_SECRET: '0123456789abcdef',
  JWT_REFRESH_SECRET: 'fedcba9876543210',
};

describe('listing photo watermarks', () => {
  it('defaults the private original bucket and canonical site URL', () => {
    const env = validate({ ...requiredEnvironment });
    expect(env.SUPABASE_ORIGINAL_BUCKET).toBe('listing-originals');
    expect(env.PUBLIC_SITE_URL).toBe('https://phsarkhmer.com');
  });

  it('strips a trailing slash from the canonical site URL', () => {
    expect(
      validate({
        ...requiredEnvironment,
        PUBLIC_SITE_URL: 'https://www.localhost.com/',
      }).PUBLIC_SITE_URL,
    ).toBe('https://www.localhost.com');
  });

  it('refuses a non-URL PUBLIC_SITE_URL', () => {
    expect(() =>
      validate({
        ...requiredEnvironment,
        PUBLIC_SITE_URL: 'www.localhost.com',
      }),
    ).toThrow('PUBLIC_SITE_URL');
  });
});

describe('outbox worker configuration', () => {
  it.each([
    ['OUTBOX_WORKER_CONCURRENCY', '0'],
    ['OUTBOX_WORKER_CONCURRENCY', '1.5'],
    ['OUTBOX_POLL_INTERVAL_MS', '0'],
    ['OUTBOX_BATCH_SIZE', '0'],
  ])('rejects invalid %s=%s values', (key, value) => {
    expect(() => validate({ ...requiredEnvironment, [key]: value })).toThrow(
      key,
    );
  });
});

describe('DEV_OTP_TOKEN', () => {
  it('is rejected in production — it would be an account-takeover bypass', () => {
    expect(() =>
      validate({
        ...requiredEnvironment,
        NODE_ENV: 'production',
        DEV_OTP_TOKEN: '000000',
      }),
    ).toThrow('DEV_OTP_TOKEN');
  });

  it('is allowed outside production', () => {
    expect(
      validate({
        ...requiredEnvironment,
        NODE_ENV: 'development',
        DEV_OTP_TOKEN: '000000',
      }),
    ).toMatchObject({ DEV_OTP_TOKEN: '000000' });
  });
});

describe('OTP_PROVIDER=plasgate credentials', () => {
  const smsCredentials = {
    SMS_PRIVATE_KEY: 'private-key',
    SMS_SECRET: 'secret',
    SMS_SENDER: 'PhsarKhmer',
  };

  it('defaults to plasgate', () => {
    expect(validate({ ...requiredEnvironment })).toMatchObject({
      OTP_PROVIDER: 'plasgate',
    });
  });

  it('rejects a production boot without SMS credentials — every code would silently fail', () => {
    expect(() =>
      validate({
        ...requiredEnvironment,
        NODE_ENV: 'production',
        OTP_PROVIDER: 'plasgate',
      }),
    ).toThrow('OTP_PROVIDER');
  });

  it('names the missing credential', () => {
    expect(() =>
      validate({
        ...requiredEnvironment,
        NODE_ENV: 'production',
        OTP_PROVIDER: 'plasgate',
        SMS_PRIVATE_KEY: 'private-key',
        SMS_SECRET: 'secret',
      }),
    ).toThrow('SMS_SENDER');
  });

  it('accepts a production boot with every SMS credential set', () => {
    expect(
      validate({
        ...requiredEnvironment,
        NODE_ENV: 'production',
        OTP_PROVIDER: 'plasgate',
        ...smsCredentials,
        FRONTEND_ORIGINS: 'https://phsarkhmer.com',
      }),
    ).toMatchObject({ OTP_PROVIDER: 'plasgate', ...smsCredentials });
  });

  it('does not require SMS credentials when the provider is supabase', () => {
    expect(
      validate({
        ...requiredEnvironment,
        NODE_ENV: 'production',
        OTP_PROVIDER: 'supabase',
        FRONTEND_ORIGINS: 'https://phsarkhmer.com',
      }),
    ).toMatchObject({ OTP_PROVIDER: 'supabase' });
  });

  it('warns but boots outside production when the sender is unconfigured', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(validate({ ...requiredEnvironment })).toMatchObject({
        OTP_PROVIDER: 'plasgate',
      });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('OTP_PROVIDER=plasgate'),
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe('PAYMENT_RECONCILE_PROVIDERS', () => {
  it('includes ABA by default, so a lost or late callback is recovered by the poller', () => {
    // Bakong has no webhook; ABA has one but it can be lost, so both are polled.
    expect(
      validate({ ...requiredEnvironment }).PAYMENT_RECONCILE_PROVIDERS,
    ).toBe('bakong,aba_payway');
  });
});

describe('FRONTEND_ORIGINS', () => {
  it('refuses a production boot with an empty list — CORS would reflect every origin', () => {
    expect(() =>
      validate({
        ...requiredEnvironment,
        NODE_ENV: 'production',
        OTP_PROVIDER: 'supabase',
      }),
    ).toThrow(
      'FRONTEND_ORIGINS must list the allowed browser origins in production',
    );
  });

  it('treats a list of nothing but separators as empty in production', () => {
    expect(() =>
      validate({
        ...requiredEnvironment,
        NODE_ENV: 'production',
        OTP_PROVIDER: 'supabase',
        FRONTEND_ORIGINS: ' , ',
      }),
    ).toThrow('FRONTEND_ORIGINS');
  });

  it('accepts a comma-separated production list', () => {
    const env = validate({
      ...requiredEnvironment,
      NODE_ENV: 'production',
      OTP_PROVIDER: 'supabase',
      FRONTEND_ORIGINS: 'https://phsarkhmer.com, https://www.phsarkhmer.com',
    });

    expect(parseFrontendOrigins(env.FRONTEND_ORIGINS)).toEqual([
      'https://phsarkhmer.com',
      'https://www.phsarkhmer.com',
    ]);
  });

  it('leaves an empty list alone outside production, where localhost ports vary', () => {
    expect(validate({ ...requiredEnvironment })).toMatchObject({
      FRONTEND_ORIGINS: '',
    });
  });
});

describe('JWT secrets', () => {
  it('refuses to boot when the refresh secret equals the access secret', () => {
    // One secret would let a long-lived refresh token pass as an access token,
    // so the short access lifetime and the `gen` rotation stop meaning anything.
    expect(() =>
      validate({
        ...requiredEnvironment,
        JWT_SECRET: '0123456789abcdef',
        JWT_REFRESH_SECRET: '0123456789abcdef',
      }),
    ).toThrow('JWT_REFRESH_SECRET');
  });

  it('accepts two different secrets', () => {
    expect(
      validate({
        ...requiredEnvironment,
        JWT_SECRET: '0123456789abcdef',
        JWT_REFRESH_SECRET: 'fedcba9876543210',
      }).JWT_REFRESH_SECRET,
    ).toBe('fedcba9876543210');
  });
});

describe('INTERNAL_RECONCILE_SECRET', () => {
  it('treats an absent or blank value as disabled, not a validation error', () => {
    expect(
      validate({ ...requiredEnvironment }).INTERNAL_RECONCILE_SECRET,
    ).toBeUndefined();
    expect(
      validate({
        ...requiredEnvironment,
        INTERNAL_RECONCILE_SECRET: '',
      }).INTERNAL_RECONCILE_SECRET,
    ).toBeUndefined();
    expect(
      validate({
        ...requiredEnvironment,
        INTERNAL_RECONCILE_SECRET: '   ',
      }).INTERNAL_RECONCILE_SECRET,
    ).toBeUndefined();
  });

  it('rejects a value shorter than 16 characters', () => {
    expect(() =>
      validate({
        ...requiredEnvironment,
        INTERNAL_RECONCILE_SECRET: 'too-short',
      }),
    ).toThrow('INTERNAL_RECONCILE_SECRET');
  });

  it('accepts and trims a 16+ character value', () => {
    expect(
      validate({
        ...requiredEnvironment,
        INTERNAL_RECONCILE_SECRET: '  abcdefghijklmnop  ',
      }).INTERNAL_RECONCILE_SECRET,
    ).toBe('abcdefghijklmnop');
  });
});

describe('INTERNAL_JOBS_SECRET', () => {
  it('treats an absent or blank value as disabled, not a validation error', () => {
    expect(
      validate({ ...requiredEnvironment }).INTERNAL_JOBS_SECRET,
    ).toBeUndefined();
    expect(
      validate({
        ...requiredEnvironment,
        INTERNAL_JOBS_SECRET: '   ',
      }).INTERNAL_JOBS_SECRET,
    ).toBeUndefined();
  });

  it('rejects a value shorter than 16 characters', () => {
    expect(() =>
      validate({
        ...requiredEnvironment,
        INTERNAL_JOBS_SECRET: 'too-short',
      }),
    ).toThrow('INTERNAL_JOBS_SECRET');
  });

  it('accepts and trims a 16+ character value', () => {
    expect(
      validate({
        ...requiredEnvironment,
        INTERNAL_JOBS_SECRET: '  jobssecret16chars  ',
      }).INTERNAL_JOBS_SECRET,
    ).toBe('jobssecret16chars');
  });

  it('refuses to boot with the same value as the reconcile secret', () => {
    // One value for both routes is the shared, replayable credential this
    // split exists to remove.
    expect(() =>
      validate({
        ...requiredEnvironment,
        INTERNAL_RECONCILE_SECRET: 'abcdefghijklmnop',
        INTERNAL_JOBS_SECRET: 'abcdefghijklmnop',
      }),
    ).toThrow('INTERNAL_JOBS_SECRET must differ');
  });

  it('accepts two different values', () => {
    const env = validate({
      ...requiredEnvironment,
      INTERNAL_RECONCILE_SECRET: 'abcdefghijklmnop',
      INTERNAL_JOBS_SECRET: 'qrstuvwxyz012345',
    });

    expect(env.INTERNAL_RECONCILE_SECRET).toBe('abcdefghijklmnop');
    expect(env.INTERNAL_JOBS_SECRET).toBe('qrstuvwxyz012345');
  });
});

describe('APP_ROLE', () => {
  it('defaults to all, the single-process shape every deploy had before the switch', () => {
    expect(validate({ ...requiredEnvironment }).APP_ROLE).toBe('all');
  });

  it.each(['api', 'worker', 'all'])('accepts %s', (role) => {
    expect(validate({ ...requiredEnvironment, APP_ROLE: role }).APP_ROLE).toBe(
      role,
    );
  });

  it('rejects an unknown role instead of silently running everything', () => {
    expect(() =>
      validate({ ...requiredEnvironment, APP_ROLE: 'cron' }),
    ).toThrow('APP_ROLE');
  });
});

describe('DATABASE_POOL_MAX', () => {
  it('rejects a pool above 20 — every instance draws on the same project limit', () => {
    expect(() =>
      validate({ ...requiredEnvironment, DATABASE_POOL_MAX: '21' }),
    ).toThrow('DATABASE_POOL_MAX');
  });

  it('accepts an explicit per-role override up to 20', () => {
    expect(
      validate({ ...requiredEnvironment, DATABASE_POOL_MAX: '5' })
        .DATABASE_POOL_MAX,
    ).toBe(5);
  });

  it('leaves the default to the role, so the pool follows APP_ROLE', () => {
    expect(
      validate({ ...requiredEnvironment }).DATABASE_POOL_MAX,
    ).toBeUndefined();
  });

  it('treats the blank line the example ships as unset, not as zero', () => {
    expect(
      validate({ ...requiredEnvironment, DATABASE_POOL_MAX: '   ' })
        .DATABASE_POOL_MAX,
    ).toBeUndefined();
  });
});
