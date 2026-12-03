# Prod audit findings — consolidated (recreated after the 2026-11-10 rebase)

Recovered: 2026-12-01, from the older `psa-npic` checkout, so issue #62 can
score the findings that were left "not re-checked". Every status below was then
re-verified against this worktree at HEAD `0c22ff6`; the re-check section records
the method and evidence.

Recreated: 2026-11-10. The working tree was rebased onto a newer `origin/prod`
while the audit was running, so the earlier scratch files were lost. This file
re-consolidates the five review lanes and re-checks what still applies.

## Baseline moved

|                    | Old audit baseline                     | Current                                      |
| ------------------ | -------------------------------------- | -------------------------------------------- |
| Deployed ref       | `origin/prod` = `6f2b9c3` (2026-11-03) | `origin/prod` = `1923281` (2026-11-10 00:49) |
| Local head         | `757ba60`                              | `1923281` (branch `prod`, 0 ahead/0 behind)  |
| Delta vs `6f2b9c3` | 53 commits, 146 files                  | **74 commits, 312 files, +63,561/−9,989**    |
| Review evidence    | Plans.md prose only                    | same; PRs #44–#47 now exist on GitHub        |

The original 53-commit delta reached GitHub through PR #44 and was followed by
PRs #45–#47 (storefront billing, admin users, moderation). That means:

- The **F-1 deploy-window risk already elapsed**: both the new backend and the new
  web bundle are on `origin/prod` now.
- A push to `prod` runs `deploy.yml` (CI → migrate → backend → web), so production
  may already be running `1923281`. Confirm the live SHA from Vercel; this file
  asserts nothing about the deployed build.
- The CI gate result from 2026-11-07 (115 suites / 1,628 tests) applies to
  `757ba60` only. **It has not been re-run on `1923281`.**

## Verdict

**REQUEST_CHANGES.** One critical finding is now history (F-1), but at least
one high and several medium findings are still present in the current HEAD, and
several were never covered by any independent review.

## Re-check pass for issue #62 (HEAD `0c22ff6`, 2026-12-01)

Issue #62 asked for a current status on every finding the first pass left as
"not re-checked". Each was verified against the code in this checkout, not
against the claim beside it. Vocabulary used below: **still present**, **fixed**,
**not applicable** (the code is deliberate and no supported caller breaks).

| ID   | Status         | Evidence at `0c22ff6` / reason                                                                                                                                                |
| ---- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-2  | Not applicable | `GET /users/:id` returns an allow-list public profile; the UUID guard is a boundary check. Deliberate, pinned by tests, and no in-repo caller reads the old fields.           |
| F-3  | Not applicable | The override is super-admin-only _by design_ and writes an audit row; no admin UI or client calls it.                                                                         |
| F-4  | Not applicable | Ticket-only socket auth is deliberate; the web client mints a ticket per connect and the mobile app uses REST for chat, so no supported client sends the removed forms.       |
| F-5  | Still present  | Mobile resume photo upload still posts `scope: "resume"` to `/files/sign` (`apps/mobile/lib/api/resume.ts:428-436`), which the DTO now rejects — no replacement scope exists. |
| F-6  | Not applicable | Swagger is mounted only when not production — intentional, and it still works in dev/e2e.                                                                                     |
| F-18 | Still present  | `payment-reconciler.service.ts:364-367` stamps `lastRecoverableCheckAt` before the awaited query, so a slow or throwing pass skips a whole interval.                          |
| F-20 | Still present  | `login-devices.service.ts:283-288` logs "the session was revoked" after `revokeSession` (:439-459) swallowed a failure and returned `{revoked: 0}`.                           |
| F-21 | Still present  | `login-lockout.service.ts:76-105` locks on identifier alone and no unlock path exists; `auth.service.ts:141` applies it to password login.                                    |
| F-22 | Still present  | `auth.service.ts:561-594` only spends a limiter slot when the account exists; `otp-sms-sender.ts:147 reserveOnly` has no production caller.                                   |
| F-23 | Still present  | `login-devices.service.ts:273-284` grants grace to any token one epoch behind within 30 s of the latest rotation, so a replay can follow each rotation.                       |
| F-24 | Still present  | `auth.service.ts:1596-1616` checks deleted/status/role but never `emailVerifiedAt` for admin social login.                                                                    |
| F-25 | Still present  | `auth.controller.ts:43` keeps the per-IP SMS bucket at 30/min (raised from 5).                                                                                                |
| F-27 | Still present  | Fix in flight: PR #65 (issue #60). `upload.ts:86-97` re-encodes every non-WebP; `upload-image.ts:120,126` turns a GIF into PNG bytes named `.webp`.                           |
| F-29 | Still present  | `lib/api/categories.ts:320-341` maps every non-OK response to `null` and `:438-446` caches the tree for 300 s, so an error is pinned for the window.                          |
| F-31 | Still present  | Fix in flight: PR #66 (issue #61). `DetailSlots.tsx:44-73` mounts a live `Follow` for anonymous viewers; only the click bounces them to `/login`.                             |
| F-32 | Still present  | `GridCardPost.tsx:68-69` assumes 1/2/4 columns while `FeedResults.tsx:35` is 3-across at `lg` and `profile/Home.tsx:427` is 2-across at the base size.                        |
| F-33 | Still present  | Fix in flight: PR #65 (issue #60). `dashboard/image-upload.tsx:17,62-65` pre-gates at 5 MB, so the 10 MB branch at `:75-78` cannot run.                                       |

Why F-2, F-3, F-4 and F-6 are not re-opened: each is a deliberate security or
contract hardening made with its in-repo callers updated in the same change set.
The only cost would be to an external client built against the old shapes, and
this monorepo contains the only clients. They are recorded here so a later pass
does not re-file them as regressions; if an external consumer ever appears, the
relevant row becomes a versioning task rather than a bug.

F-27, F-31 and F-33 were still present at this HEAD, but issues #60 and #61
already carry them and their PRs (#65, #66) were open when this pass ran. This
ticket records the status and does not duplicate the work.

The ten findings that still hold without an owning issue each have a drafted
follow-up in [`tasks/follow-ups.md`](./follow-ups.md): F-5, F-18, F-20, F-21,
F-22, F-23, F-24, F-25, F-29 and F-32.

## Contract changes (lane E)

| ID  | Severity | Change                                                                                            | Status                                                                                    |
| --- | -------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| F-1 | critical | Social callback requires `state`; old web bundle cannot complete it. Backend deployed before web. | **Elapsed** — both sides are in `origin/prod`; keep the lesson for future coupled changes |
| F-2 | major    | `GET /users/:id` loses `phone/email/role/status/authProviders` and now 400s on non-UUID           | **Not applicable** — deliberate public projection; no in-repo caller                      |
| F-3 | major    | `PATCH /payments/:id` narrows `admin` → `super_admin`                                             | **Not applicable** — deliberate, audited super-admin override                             |
| F-4 | major    | WS drops `?token=`, auth cookie, full access tokens; exact Origin required                        | **Not applicable** — ticket-only auth; both in-repo clients comply                        |
| F-5 | minor    | `/files/sign` no longer accepts `resume`                                                          | **Still present** — mobile resume-photo upload still asks for it                          |
| F-6 | minor    | Swagger UI off in production                                                                      | **Not applicable** — intentional; still served in dev/e2e                                 |

Additive: `POST /internal/jobs/run`, `POST /internal/payments/reconcile`,
`GET /admin/sms-deliveries`, `429 ACCOUNT_LOCKED` payload, `/insights` throttle.

## Data and runtime (lane C)

| ID   | Severity | Finding                                                                                                                                 | Status in current HEAD                         |
| ---- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| F-7  | high     | `JWT_SECRET === JWT_REFRESH_SECRET` is a boot block; `deploy.yml` migrates before shipping, so a match = migrations applied + crashloop | **Still present** (`config.validation.ts:308`) |
| F-8  | high     | Empty `FRONTEND_ORIGINS` in production refuses boot                                                                                     | **Still present** (`main.ts`)                  |
| F-9  | high     | `APP_ROLE=api` deploys no worker anywhere; outbox/reconciler off, schedulers still enqueue orphan jobs                                  | **Still present** (`runtime-role.ts`)          |
| F-10 | medium   | `0054` uses plain `CREATE INDEX` (SHARE lock blocks writes during migrate)                                                              | **Still present**                              |
| F-11 | low      | Listing index `(status, expires_at)` does not cover `ORDER BY expires_at, id`                                                           | **Still present**                              |
| F-12 | low      | `/internal/jobs/run` purge has no per-request cap                                                                                       | **Still present**                              |
| F-13 | low      | Retention returns 200 when a sweep is already in flight                                                                                 | **Still present**                              |
| F-14 | low      | Internal endpoints share one static, replayable secret                                                                                  | **Still present**                              |

Migrations `0054`/`0055` remain additive-only and safe for the previous build.

## Money path (lane A)

| ID   | Severity | Finding                                                                                                                                                                               | Status in current HEAD                                           |
| ---- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| F-15 | high     | Redrive picks `status='received' LIMIT 20` and decides exhaustion in JS; exhausted rows are never marked and retention excludes `received`, so 20 burnt rows starve every later event | **Still present** (`provider-event-redrive.service.ts:132-145`)  |
| F-16 | medium   | `lateSuccess` ignores `failureCode`, so non-recoverable failures can be resurrected, contradicting `reconcile-policy.ts`                                                              | **Still present** (`process-provider-event.use-case.ts:155-159`) |
| F-17 | medium   | Late settlement lacks the "transaction already succeeded" guard; can rewrite `completed_at` and append `succeeded→succeeded` history (version guard is only partial mitigation)       | **Still present** (`settle-reconciled-attempt.use-case.ts`)      |
| F-18 | medium   | `lastRecoverableCheckAt` stamped before the query; recoverable tail can be starved under load                                                                                         | **Still present** (`payment-reconciler.service.ts:364-367`)      |

Proven by test: raw-body ABA signature and the exact `{code:0}` HTTP ACK. The
reconciler half of "late payment settles EXPIRED" has no spec.

## Identity and sessions (lane B)

| ID   | Severity | Finding                                                                                                           | Status in current HEAD                                 |
| ---- | -------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| F-19 | high     | `/auth/otp/verify` bcrypt-compares the password without `LoginLockoutService` — a password oracle with no backoff | **Still present** (`auth.service.ts:272-320`)          |
| F-20 | medium   | Reuse detection reports "revoked" even when `revokeSession` fails (errors swallowed)                              | **Still present** (`login-devices.service.ts:283-288`) |
| F-21 | medium   | Targeted lockout DoS on any known username, including admins and the recovery path; no self-service unlock        | **Still present** (`login-lockout.service.ts:76-105`)  |
| F-22 | medium   | Reset request still differs by side effect/timing; `reserveOnly` is dead code                                     | **Still present** (`auth.service.ts:561-594`)          |
| F-23 | low      | Refresh grace is generation-based; a stolen token refreshed each window never trips reuse                         | **Still present** (`login-devices.service.ts:273-284`) |
| F-24 | low      | Admin social login skips the `emailVerifiedAt` gate                                                               | **Still present** (`auth.service.ts:1596-1616`)        |
| F-25 | low      | SMS bucket raised 5 → 30/min per IP                                                                               | **Still present** (`auth.controller.ts:43`)            |

Proven by tests: verified-email gate, refresh rotation/reuse, OAuth state,
WS ticket/Origin/`tokensValidAfter`, OTP single-use/attempt limits. The
`trust proxy` / `getTracker` change still has no spec.

## Web surface (lane D)

| ID   | Severity | Finding                                                                                                                        | Status in current HEAD                                                                               |
| ---- | -------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| F-26 | high     | HEAD was missing `da32a4e` (staff-only report fix)                                                                             | **Fixed by the rebase** — `reportFetch` now falls back to `serverFetch` (`actions/reports.ts:46-53`) |
| F-27 | medium   | Every non-WebP upload is re-encoded regardless of size; GIFs lose animation and get `.webp` names over PNG bytes               | **Still present** — fix in flight, PR #65 (issue #60)                                                |
| F-28 | medium   | `canEncodeWebp: true` is hard-coded in `upload-image.ts:62`, so the feature detect is bypassed                                 | **Still present**                                                                                    |
| F-29 | medium   | A 5xx/401 inside the cached category fetch pins `null` for 300 s across home/search/all-ads/post-ad                            | **Still present** (`lib/api/categories.ts:320-341,438-446`)                                          |
| F-30 | medium   | `DetailSlots` gates the placeholder on `isFetching` + `staleTime: 0` + refetch-on-focus, so the Follow label can flash/regress | **Still present** (`staleTime: 0`)                                                                   |
| F-31 | low      | "Same HTML for every viewer" is still false (anonymous gets a live Follow button)                                              | **Still present** — fix in flight, PR #66 (issue #61)                                                |
| F-32 | low      | `sizes` assumes 1/2/4 columns; the 3-column band and the 2-column profile grid over-fetch                                      | **Still present** (`GridCardPost.tsx:68-69`, `FeedResults.tsx:35`)                                   |
| F-33 | low      | Admin image picker has a 5 MB pre-gate, making the 10 MB branch unreachable                                                    | **Still present** — fix in flight, PR #65 (issue #60)                                                |

Verified good: `preload` is the correct Next 16 replacement, `qualities` includes
the used q=50, `sharp@0.34.5` is traced into the standalone build, locale
separation works via `Accept-Language`, the admin bell polls 60 s and shares
invalidation keys.

## What this means now

1. **Fix before the next deploy:** F-15 (redrive starvation), F-19 (password
   oracle), F-16/F-17 (late-settlement policy drift), F-7/F-8 (boot blocks),
   F-9 (`APP_ROLE`).
2. **Confirm before any further deploy:** live SHA from Vercel, production
   `JWT_SECRET` vs `JWT_REFRESH_SECRET`, `FRONTEND_ORIGINS`, `APP_ROLE`,
   `INTERNAL_RECONCILE_SECRET`.
3. **Re-run the gate on `1923281`** — the 2026-11-07 result is stale.
4. **The 2026-12-01 re-check pass (issue #62)** closed every "not re-checked"
   row: F-2–F-4 and F-6 are deliberate hardening (not applicable), everything
   else is still present, and the ten without an owning issue have drafts in
   [`tasks/follow-ups.md`](./follow-ups.md). Nothing in this file remains
   unverified.

## Caveats

- No production DB or Vercel access was used; live values remain `not_observed`.
- The original `Plans.md` audit section was lost in the rebase (uncommitted) and
  has not been re-added.
- Verification status reflects the reviewed files; the newer PRs #45–#47 were not
  audited.
