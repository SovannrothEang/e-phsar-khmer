# e-phsar-khmer feature map

Inventory of `apps/backend` (28 modules, ~200 routes, 6 BullMQ queues) and `apps/web` (79 routes, 68 action modules, ~170 backend call sites) as of commit `cbd6224` (Dec 19, 2026), built from two independent code-reading passes. Mobile (`apps/mobile`) is out of scope, so a "no web caller" row may still be used by the mobile app.

The spine below is organized by backend capability domain rather than by NestJS module or web route.

**Status key:** 🟢 Live (backend + web both wire it) · 🟡 Backend-only (no web caller found; mobile not checked) · 🔴 Web-stub (UI exists, doesn't call the API) · 🟠 Backend-partial (route exists, feature incomplete server-side) · ⚪ Design-only (docs/README, no code) · ⚠️ Unverified (the two reports disagree or a claim wasn't checked against code)

---

## 1. Identity & access

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Password login (username or phone) | `POST auth/login` | 🟢 | Email login is not supported. Tiered lockout: 15 fails→15min, 10→5min, 5→1min. |
| Phone + password login | Password check, then SMS OTP | 🟢 | `auth/otp/login` → `auth/otp/verify`. |
| Registration (phone OTP) | `auth/register` → OTP flow | 🟢 | |
| Password reset | Request/verify/confirm, 3 steps | 🟢 | Always answers "sent" — no account enumeration. |
| Google / Facebook sign-in | Popup OAuth, link/unlink | 🟢 | Web labels Facebook as "Login with Meta". |
| **Telegram sign-in** | `POST auth/telegram` exists on backend | 🔴 | 3 of 4 buttons (Login, Register, Admin Login) have **no handler**; `LinkedAccountsRows.tsx` has an `onClick` that unlinks an already-linked account or toasts "not available yet". |
| **Apple sign-in** | — | 🔴 | Button exists, no handler, no backend route found either. |
| Refresh / logout / devices | Rotating refresh w/ reuse detection, per-device sessions | 🟢 | `auth/devices`, `revoke-others`. Stolen token revokes whole session. |
| **Passkeys** | — | ⚪ | Web page is a placeholder ("not built yet"); no backend route. |
| User profile (self) | Edit profile, username, password, avatar/cover | 🟢 | |
| Profile privacy / discoverability | `/settings/privacy` (5 public / only-me toggles: gender, DOB, phone, email, location) | 🟢 | Persisted via `PATCH users/me`. |
| Phone management | Add/edit/remove/primary contact phones + OTP primary-phone change | 🟢 | Only the primary-phone-change flow (`/users/me/phones/otp` → `/verify`) is OTP-verified; adding/editing secondary phones is not. Only one primary phone per user. |
| Blocks | Block/unblock, checked both directions | 🟡 | `GET/POST users/me/blocks` exists on backend; **no web caller found**. |
| Follows | Follow/unfollow, followers/following lists | 🟢 | Refused if either side blocked the other. |
| Billing addresses | CRUD for checkout | 🟢 | |
| Account deletion | Soft delete, 90-day recovery, then hard purge | 🟢 | Password-confirmed dialog on web. |
| Public user search | `GET users/search` (30/min) | 🟡 | **No web caller found.** |
| `GET users/:id` | Allow-listed public profile by user ID | 🟡 | Uses the public-profile allow-list (`getPublicProfileById`, not the full user row); **no web caller found**. |

## 2. Catalogue (listing taxonomy)

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Locations | Province → district → commune cascade (25/208/1,652 rows) | 🟢 | Public, bilingual, used in post form + checkout address picker. |
| Categories / subcategories | Bilingual catalogue, per-subcategory `field_schema` drives the post form | 🟢 | Locale resolution: requested → en → slug. |
| Brands & models | Lookup tables, filtered by subcategory | 🟢 | |
| Attributes | Generic picklists (color, RAM, body type, etc.), scoped to subcategories | 🟢 | `type` param is **not validated** — a typo silently creates a new set. |
| Product specs | Static spec sheet pages per model (car/bike/phone/tablet/watch) | 🟢 | Public `GET products/:brand/:model`; admin CRUD by family. One spec per model, not per variant. Required in the web post form for 5 categories (`cars-for-sale`, `motorcycles-for-sale`, `phones`, `tablets`, `smart-watches`). |

## 3. Listings (the core marketplace)

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Public feed / search / all-ads | Facets, trigram search fallback, infinite load-more | 🟢 | |
| Trending | `listings/trending` | 🟢 | Live on web home. |
| Nearby | `listings/nearby?lat&lng&radiusKm` | 🟡 | **No web caller found** (used by mobile per `ARCHITECTURE.md`). |
| Listing detail | Gallery, specs, seller card, contact, like/save, report, apply | 🟢 | |
| Create & publish (real form) | 146 subcategories via hardcoded allowlist (`REAL_FORM_SUBCATEGORIES` in `lib/post-form-subcategories.ts`) | 🟢 | Two-step: create draft → publish (sets 30-day expiry). Covers all seeded subcategories; gated by slug allowlist rather than whether `field_schema` is populated. |
| **Create & publish (fallback form)** | Any subcategory slug outside `REAL_FORM_SUBCATEGORIES` (including admin-created ones) | 🔴 | `DynamicForm.handleSubmit` only toasts "not wired yet" — **never calls the API**. Because routing checks the hardcoded slug allowlist rather than `field_schema`, any newly created admin subcategory falls into `DynamicForm` and cannot be published regardless. **Highest-impact gap found.** |
| Edit / delete own listing | | 🟢 | |
| Listing expiry | Hourly sweep, `listing.expiring` (T-3d) / `listing.expired` events | 🟢 | `expires_at` is stored at publish time; what's derived at read time is the expired *state* (row `status` stays `active`). |
| Photo processing | Originals → watermarked public derivatives (BullMQ) | 🟢 | |
| Photo processing retry | `POST listings/:id/photos/:photoId/retry` | 🟡 | Owner retry for failed photo jobs; **no web caller found**. |
| Moderation (remove/inactivate/restore) | Staff actions on any listing | 🟢 | Remove is permanent; inactivate is reversible. |
| Reactions (like/save) | Idempotent toggles | 🟢 | |
| Insights | Account-wide engagement aggregate across all of a seller's listings | 🟢 | `GET insights/me` (not a per-listing breakdown). `views_count` column is unused. |

## 4. Jobs

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Job applications | Apply to a job listing; starts an encrypted chat message | 🟢 | Dedup via idempotent `clientMessageId`; résumé frozen into a snapshot at apply time; duplicate apply → 409. |
| Applicant tracking | Poster marks viewed/hired/rejected; applicant checks status | 🟢 | First poster read auto-moves `pending`→`viewed`. |
| Resume / CV builder | 8-step wizard (personal, education, experience, skills, etc.) + attachments | 🟢 | `PATCH /resume` updates top-level summary/hobbies/job preferences only (not replace-all); individual sections use per-section `PUT`/`DELETE` routes. |

## 5. Messaging

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| 1:1 chat | Inbox, threads, text/image/voice/location, read receipts | 🟢 | One conversation row per user pair; blocked users get 403. |
| End-to-end encryption | X3DH + double ratchet, multi-device key bundles | 🟢 | Both sides implement the full E2E stack (keys, devices, nudge). |
| Encrypted backup | Passcode-protected chat history backup | 🟢 | |
| Encrypted attachments | Signed upload, sign/complete flow | 🟢 | Orphaned attachments (never completed) purged hourly. |
| Realtime delivery | WebSocket `/ws/chat`, 60s ticket auth | 🟢 | Polling fallback (3s→10s→30s) when socket is down. |
| **Push notifications for chat** | — | 🟠 | FCM/APNs not started. Backgrounded tab only catches up on next poll. |
| Conversation delete (hide) | `DELETE /chats/:conversationId` — hides a thread from own inbox only | 🟢 | Distinct from per-message delete (below). |
| Message delete | — | ⚪ | Not built, by design per docs. |

## 6. Notifications

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| In-app feed | List, mark read/unread, delete | 🟢 | |
| SMS (opt-in) | Outbox-backed notification SMS (`auth.phone.verify` / `auth.password.reset` allowlist) | 🟡/🟠 | No production caller currently passes `sendSms: true`; distinct from OTP SMS (which bypasses this path via `OtpSmsSender`). Rate-limited per-user and globally; fails closed; needs verified primary phone. Real PlasGate SMS delivery is unverified end-to-end. |

## 7. Trust & safety

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Report a listing / user | Reasons list, evidence upload for user reports | 🟢 | One pending report per reporter+target. Approval takes the target down in the same transaction. |
| Report thresholds | Alert staff at N reports (default 5) | 🟢 | Notification only — nothing auto-happens past the threshold. |
| Feedback | Anyone can submit (anon or signed in), with up to 6 images (5 MB each) | 🟢 | `POST /feedback` accepts multipart directly (uploads inline; no separate attachment-signing route). |
| Banned phones | Registration wall | 🟡 | Table exists; **no in-app writer found** — likely populated out-of-band. |

## 8. Monetization

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Subscriptions / tiers | Bronze/silver/gold per category group, 3/6/12-month terms | 🟢 | One active subscription per user per group; status derived from dates. |
| Free plan & allowances | Per-subcategory listing caps | 🟢 | |
| Checkout | Pick provider → KHQR code → poll/WebSocket for settlement | 🟢 | |
| **ABA PayWay** | Backend provider + webhook implemented | 🔴 | Filtered out of the web's provider list — comment says "merchant API not ready". Bakong KHQR is the only visible option. |
| Payment ledger | Double-entry ledger on successful payments | 🟢 | Every posting balanced; webhook events deduped by `(provider, eventId)`. |
| Manual payment override | `PATCH /payments/:id` (optimistic-locked status override + audit row) | 🟡 | `super_admin`-only on backend; **no web UI**. |
| **Refund / capture / void** | — | 🟠 | Refunds are explicitly blocked in `payment.controller.ts` even for admins ("Every purchase is final" → 400); capture/void are not implemented. |
| **Payment failure notifications** | — | 🟠 | Not started. |
| Advertisements (banners) | Super-admin-managed, by placement | 🟢 | |

## 9. Back office (staff)

| Feature | What it does | Status | Notes |
| --- | --- | --- | --- |
| Dashboard stats | Stat cards, 90-day timeseries; `GET /admin/chat-metrics` | 🟢 | Stat cards and timeseries are live on web; **`GET /admin/chat-metrics` has no web caller**. |
| User management | List/create/edit/suspend/restore/delete | 🟢 | Last super_admin can't be removed; nobody can act on themselves. |
| Catalogue CRUD | Categories, subcategories, brands, models, attributes, product specs | 🟢 | |
| Listings moderation | Remove/inactivate/restore | 🟢 | |
| Subscriptions admin | Catalogue config + manual grant/revoke per user | 🟢 | |
| Advertisements admin | Banner CRUD | 🟢 | `super_admin` only — enforced on the backend (`@Roles('super_admin')`), not just hidden in the sidebar. |
| Reports queue | Review user/listing reports | 🟢 | |
| Report reasons CRUD | `GET/POST/PATCH/DELETE admin/reports/reasons` | 🟢 | List read is wired on web; create/update/delete routes exist on backend without a web CRUD screen. |
| Feedback inbox | Review submitted feedback | 🟢 | |
| Staff notifications inbox | `/wanderer/dashboard/notifications` (reports, edited listings, threshold alerts) | 🟢 | Uses the shared `/notifications` API for staff accounts. |
| Settings | Report thresholds, support contacts (5 allowlisted keys) | 🟡 | No cache; reads never throw, fall back to default. **No web dashboard page or caller exists.** |
| Team management | super_admin manages other staff accounts/roles | 🟢 | Page-level check, not just sidebar. |
| SMS delivery audit | `GET admin/sms-deliveries` | 🟡 | Route exists (`@Roles('admin', 'super_admin')`); **no web caller found**. |
| **Role gating is deliberately split by role, not tiered** | Categories/Listings/Subcategories/Attributes/Product Specs/Subscriptions (`Subscription Users` + `Premium`) require `@Roles('admin')`; `Manage Users` (`/admin/users`) allows both staff roles | 🟢 | `super_admin` is intentionally hidden from catalogue/listings/subscriptions in the sidebar and gets a backend 403 on those routes. **Manage Users (`/wanderer/dashboard/users`) is NOT 403 for `super_admin`**: `AdminController` is `@Roles('admin', 'super_admin')`, the page has no role check, and `super_admin` has exclusive authority on `/admin/users` to manage staff accounts/roles (`assertCanManageUser`). `super_admin`'s real backend scope covers Dashboard, Team, Advertisements, Reports, Feedback, `/admin/users`, `/admin/settings`, `/admin/sms-deliveries`, `/admin/chat-metrics`, and exclusive `PATCH /payments/:id`. |

## 10. Platform / infrastructure (not user-facing features)

- **Files:** signed uploads to Supabase Storage, client does the actual PUT. Size/format checks are client + bucket side only for direct uploads; magic-byte checks only apply to multipart server uploads.
- **Outbox:** transactional outbox (SMS, 4 payment event types) with hourly retention sweep.
- **BullMQ queues:** `payments`, `listing-expiry`, `listing-photos`, `chat-maintenance`, `resume-maintenance`, `entitlements`.
- **Internal cron hooks:** `POST internal/jobs/run` (outbox retention + account purge) and `POST internal/payments/reconcile` (payment reconciliation) — lets a scale-to-zero host drive maintenance sweeps from an external cron.
- **Localization (`en`/`km`):** Marketplace browsing, listing detail, settings, `/me`, sell flow, `/insight`, public profiles, and CV builder are bilingual; auth, feedback, legal/help pages, `DynamicForm`, and `/wanderer` admin remain English-only.
- **Activity:** last-seen tracking, 60s in-memory throttle.
- **Tenant (org billing):** ⚪ design-only — a README, no code or schema.
- **OpenAPI:** code-first (Swagger decorators generate the doc at boot, served at `/api/docs` outside production). No spec file is checked in. Web's types are hand-written, not generated. This **contradicts** `AGENTS.md` rule #3 ("Strong typing + OpenAPI contract-first").

---

## Work in progress, stubs & dead code (ranked by user impact)

1. **Admin-created subcategories can't be published** — `post/(publish)/page.tsx` routes to `ListingPostForm` via a hardcoded 146-slug allowlist (`REAL_FORM_SUBCATEGORIES` in `lib/post-form-subcategories.ts`), not by checking whether `field_schema` is populated. Any new admin-created subcategory falls into `DynamicForm`, whose submit never calls the create API.
2. **Five core categories require staff-created Product Specs before sellers can publish** — `cars-for-sale`, `motorcycles-for-sale`, `phones`, `tablets`, and `smart-watches` require selecting a pre-created spec page in the web post form (picker capped at 200 per family).
3. **Telegram sign-in** is wired on the backend (`POST auth/telegram`) but inert on 3 of 4 web buttons (Login, Register, Admin Login have no handler; Linked Accounts only unlinks an already-linked account or toasts "not available yet"). Front-end only fix.
4. **Real PlasGate SMS delivery is unverified end-to-end** — unit-tested and fails closed, but not yet exercised against an approved sender ID; notification-triggered SMS (`sendSms: true`) also has no production callers.
5. **ABA PayWay** is implemented end-to-end on the backend (provider + webhook) but hidden on the web pending merchant setup.
6. **Payment capture/void and failure-path notifications** are not implemented server-side; refunds are explicitly blocked in code (`payment.controller.ts` returns 400 — "Every purchase is final").
7. **Apple sign-in and passkeys** — buttons exist, nothing behind them on either side.
8. **`/test` route** (`apps/web`) is public, unlinked, and its `createProject` action fakes success without saving. Looks like leftover scaffolding to delete.
9. **Dead code** not imported anywhere: `components/auth/OtpForm.tsx`, `lib/e2e/stub-engine.ts`, `actions/admin-feedback.ts`, and ~16 unused per-attribute action files (`actions/accessory.ts`, `bathroom.ts`, etc. — admin Attributes screen uses `actions/admin-attributes.ts` instead).
10. **Chat has no push notifications** (FCM/APNs not started) — a backgrounded tab only catches up on the next poll.
11. **`ARCHITECTURE.md` drift**: the admin SMS-deliveries endpoint is documented as "not built" but exists; the admin-listings route table is missing `inactivate` and lists a PATCH/DELETE that don't exist; the idempotency-middleware doc contradicts itself on whether a different body + same key returns 422 or a cached response; and `ARCHITECTURE.md:678` still claims `GET users/:id` over-exposes full user fields even though the endpoint already returns the allow-listed public profile (`getPublicProfileById`).

---

## Open discussion points

1. Fix the publish dead-end for admin-created subcategories (replace or back the hardcoded `REAL_FORM_SUBCATEGORIES` allowlist instead of falling into `DynamicForm`) and decide how staff will keep Product Specs populated for the 5 spec-gated categories (`cars-for-sale`, `motorcycles-for-sale`, `phones`, `tablets`, `smart-watches`).
2. Decide whether Telegram/Apple/passkey buttons get built or removed; right now they're half-there and confusing.
3. OpenAPI contract-first is a stated non-negotiable in `AGENTS.md` but isn't how the code works — worth deciding whether to actually generate a spec (and codegen the web's types from it) or drop the rule.
4. The `super_admin` role is boxed out of the catalogue and subscription-grant tools by design — worth confirming that's actually the intended split, since right now "super" admin has less day-to-day catalogue/subscription reach than plain `admin`.
5. Four staff/ops backend surfaces have no web dashboard UI (`/admin/settings`, `/admin/sms-deliveries`, `/admin/chat-metrics`, `PATCH /payments/:id`) — decide which ones belong in `/wanderer/dashboard` vs. staying ops/API-only.
6. Payments: confirm that "every purchase is final / no refunds" (`payment.controller.ts` blocks refunds even for admins) is the intended product policy, and decide timeline for ABA PayWay rollout, capture/void, and failure-path notifications.
7. Whether to clean out the dead-code list (item 9 above) now or batch it with other cleanup.
