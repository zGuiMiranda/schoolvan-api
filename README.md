# schoolvan-api

API for a school van management app: the students the van carries, their contracts, monthly charges, payments and who is overdue, with push notifications for the people who run the van. A study project, built to run for free.

There are two repositories:

- **`schoolvan-api`** (this one): NestJS 12 API (ESM, Node 24, OpenTelemetry, pino). Started from [esqueleto-nest](https://github.com/zGuiMiranda/esqueleto-nest).
- **`schoolvan-app`**: **React Native app built with Expo**, **Android only**, used by the people who run the van. See [Mobile app](#mobile-app-react-native).

> **Current state:** the code is still the skeleton's. This README is the target design; the build order is in [Roadmap](#roadmap).

The app's interface is in Brazilian Portuguese. Code, API and documentation are in English.

## Contents

- [Principles](#principles)
- [Mobile app (React Native)](#mobile-app-react-native)
- [Scope](#scope)
- [Glossary](#glossary)
- [Business rules](#business-rules)
- [Data model](#data-model)
- [Charge status](#charge-status)
- [Users, operation and RBAC](#users-operation-and-rbac)
- [Authentication in the app](#authentication-in-the-app)
- [Architecture](#architecture)
- [Queue and events](#queue-and-events)
- [Scheduled jobs](#scheduled-jobs)
- [Push notifications](#push-notifications)
- [Pix](#pix)
- [API](#api)
- [Sharing types with the app](#sharing-types-with-the-app)
- [Observability](#observability)
- [Containers and deployment](#containers-and-deployment)
- [CI/CD, code quality and security scanning](#cicd-code-quality-and-security-scanning)
- [Infrastructure as code (Terraform)](#infrastructure-as-code-terraform)
- [Free infrastructure](#free-infrastructure)
- [Security and privacy (LGPD)](#security-and-privacy-lgpd)
- [Tests](#tests)
- [Roadmap](#roadmap)
- [Open decisions](#open-decisions)
- [Running locally](#running-locally)

## Principles

1. **Free services only.** Nothing that bills per use sits on the main path. Where a free tier has a limit, the limit is written down.
2. **Status is computed, not stored.** "Overdue" is a query over charges and payments, never a field someone updates by hand.
3. **Money never disappears.** A recorded payment is never deleted: it is reversed, with who and why.
4. **Everything that repeats is idempotent.** A job that runs twice, a message delivered twice and a double tap on a button all end up the same as doing it once.
5. **Well structured on purpose.** The queue, the outbox, the events, Kubernetes and Terraform are here partly to learn them: the volume doesn't need them, the learning does.
6. **Infrastructure is code.** Every cloud resource is created by Terraform and every workload by a manifest in this repository. Nothing is clicked into existence in a console.

## Mobile app (React Native)

The client of this API is a React Native app, Android only, in the `schoolvan-app` repository. Its users are the operation's members (the people who run the van). Parents have no app.

| Piece | Choice | Why |
|---|---|---|
| Base | Expo with a **development build** (not Expo Go) | Native Google Sign-In and reading bank notifications need native code, which Expo Go cannot load |
| Platform | Android only | Simpler build and push, and the phase 6 `NotificationListenerService` does not exist on iOS |
| APK build | `eas build --local` or `npx expo run:android` | Free, without spending the EAS cloud build quota |
| Sign-in | `@react-native-google-signin/google-signin` | Native sign-in; the ID token goes to `POST /auth/google` (see [Authentication in the app](#authentication-in-the-app)) |
| Tokens | `expo-secure-store` | Access and refresh tokens live in the Android Keystore, never in AsyncStorage |
| Server state | TanStack Query | Caching, refetch when the app comes back to the foreground, invalidation after recording a payment |
| API client | Generated from this API's OpenAPI document (`openapi-typescript` + `openapi-fetch`) | The contract cannot drift between repositories: a field renamed here breaks the app's build there (see [Sharing types with the app](#sharing-types-with-the-app)) |
| Push | `expo-notifications` with Firebase Cloud Messaging | Free; the device token goes to `POST /devices` |
| Deep links | From a push straight to the right screen (overdue list, payment, suggestion) | Tapping the daily digest opens the list of who owes |
| WhatsApp reminder | A `wa.me` link with the message filled in, opened by the app | Free and needs no API; available, but charging guardians is not the focus now |
| Reading incoming Pix (phase 6) | `NotificationListenerService` through a native module (Expo config plugin) | Reads only a fixed list of bank apps and sends only amount, payer name and time |
| Offline | Not in the MVP | Offline sync is a project of its own; the app needs a connection |

**MVP screens**

- Sign in with Google.
- Dashboard: due this month, received, overdue, who owes.
- Students (filter by school and period), and forms for student, guardian and school.
- A student's contract, with the first-month amount and termination (`admin` only).
- A student's charges, with the status and the payments of each.
- Record a payment and reverse one (reversal is `admin` only).
- Members and invitations (`admin` only).

Screens hide what the user's role cannot do, but the API is what decides: the app is never the permission barrier.

## Scope

**In (MVP)**

- Guardians, schools, students and contracts.
- Monthly charge generation, starting from the month the student joined the van.
- Recording payments by hand, partial ones included, and reversing them.
- Dashboard: due this month, received, overdue.
- Push to the operation's members: a daily digest of upcoming and overdue charges, and a notice when another member records a payment.
- Two people using it, with different roles.

**After the MVP**

- Static Pix "copy and paste" code per charge.
- Payment suggestions read from the bank app's notifications on Android.
- Automatic settlement through a PSP webhook (charges a fee per transaction, so it is optional).

**Out**

- Charging guardians through the system (automatic messages, email, SMS). The goal now is management, not collection.
- Late fees and interest: a late payment only produces a reminder.
- An app for parents.
- iOS.
- Offline mode.

## Glossary

| Term | Meaning |
|---|---|
| **Operation** | The van (the business). Every record belongs to one operation. |
| **Member** | A user with access to an operation, with a role (`admin` or `operator`). |
| **Guardian** | The person responsible for the student, who pays. One guardian may have several students. |
| **School** | Where the student studies. Kept as its own record so names don't get duplicated and routes can be grouped. |
| **Student** | A child the van carries. Has a guardian, a school, a grade, a period and an address. |
| **Contract** | The transport agreement for one student: trip type, monthly fee, due day, start date and end month. |
| **Reference month** | The month a charge refers to (`2027-03`). |
| **Charge** | The monthly fee of one contract for one reference month. |
| **Payment** | Money received against a charge. May be partial. |
| **Reversal** | Undoing a payment recorded by mistake. The record stays. |

## Business rules

**Contract**

- **BR-01** The trip type is `round_trip`, `to_school` (pick-up only) or `from_school` (drop-off only).
- **BR-02** The student's period is `morning`, `afternoon`, `evening` or `full_day`.
- **BR-03** The monthly fee is a whole number of reais (85, 185, 200). The API rejects cents on input. The database stores the amount in cents (`18500`): Pix needs the amount with two decimals, and this avoids a migration if a fractional amount ever appears.
- **BR-04** The due day belongs to the contract, from 1 to 31. In a month without that day, the charge is due on the month's last day (day 31 falls on February 28 or 29).
- **BR-05** A student has at most one active contract.
- **BR-06** A contract starts on a start date. The first reference month is the month of that date.
- **BR-07** A contract ends when it is terminated, with an end month. No charge is generated after it.
- **BR-08** Changing the monthly fee applies from the next generated reference month on. Charges already generated don't change.

**Charges**

- **BR-10** Every month is charged, January through December, including the July and December school holidays, from the start month to the end month.
- **BR-11** Each charge copies the contract's fee at the moment it is generated.
- **BR-12** There is at most one charge per contract and reference month (a unique constraint in the database).
- **BR-13** The first month is prorated by agreement, not by formula: when creating the contract, the first month's amount may be given. Without it, the full fee applies.
- **BR-14** If the student starts after the month's due day, the first charge is due on the start date, not on a day already past.
- **BR-15** An `admin` can adjust the amount of an open charge (discount, leaving mid-month, any other agreement), giving a reason. The adjustment is recorded. It is the same mechanism as BR-13, used later.
- **BR-16** An `admin` can cancel a charge, giving a reason. A cancelled charge leaves "due" and "overdue".

**Payments**

- **BR-20** A payment is recorded in whole reais, with a date, a method (`pix`, `cash`, `other`) and an origin (`manual`, `android_suggestion`, `psp`).
- **BR-21** A payment may be partial. The sum of a charge's valid payments may not exceed the charge's amount (422).
- **BR-22** Payments are never deleted. A reversal records who reversed it, when and why, and the amount stops counting.
- **BR-23** Recording a payment accepts an `Idempotency-Key`: the same tap repeated by the app (slow network, double tap) does not duplicate the payment.

**Reminders**

- **BR-30** Late payment carries no fee or interest. It shows up as a reminder in the daily digest.
- **BR-31** "Due soon" means an open charge due within the next 3 days (today included).

## Data model

Postgres, with versioned migrations. Every business table has an `operation_id`, and every query filters by it.

```
users            id, email (unique), name, picture, google_sub (unique), created_at
operations       id, name, pix_key?, pix_receiver_name?, pix_city?, created_at
memberships      id, operation_id, user_id, role [admin|operator], created_at
                 unique (operation_id, user_id)
invitations      id, operation_id, email, role, invited_by, expires_at, accepted_at?
                 unique (operation_id, email) among invitations not yet accepted

guardians        id, operation_id, name, phone, email?, notes?
schools          id, operation_id, name, neighborhood?
                 unique (operation_id, normalized name)
students         id, operation_id, guardian_id, school_id, name, grade, period,
                 street, number, neighborhood, complement?, created_at
contracts        id, operation_id, student_id, trip_type, monthly_fee_cents, due_day,
                 start_date, end_month?, ended_at?, end_reason?, created_by, created_at
                 partial unique (student_id) where ended_at is null

charges          id, operation_id, contract_id, reference_month (first day of the month),
                 amount_cents, due_date, cancelled_at?, cancelled_by?, cancel_reason?,
                 created_at
                 unique (contract_id, reference_month)
                 index (operation_id, due_date)
charge_adjustments
                 id, charge_id, previous_cents, new_cents, reason, adjusted_by, adjusted_at

payments         id, operation_id, charge_id, amount_cents, paid_on, method, origin,
                 external_id? (unique, to deduplicate Android and PSP),
                 registered_by, registered_at,
                 reversed_at?, reversed_by?, reversal_reason?
                 index (charge_id) where reversed_at is null

devices          id, user_id, fcm_token (unique), last_seen_at, created_at
refresh_tokens   the @nestjs/authentication store (rotation and reuse detection)
nest_outbox.*    the @nestjs/outbox tables (messages, dead letters, inbox)
```

**Why it looks like this**

- `charges.amount_cents` copies the contract's fee (BR-11), so a fee change on the contract does not rewrite the past.
- `charge_adjustments` keeps the history of adjustments (BR-15): the charge holds the current amount, the table holds how it got there.
- A reversed payment stays in the table (BR-22). Every sum uses only payments that weren't reversed.
- A unique `external_id` makes settlements coming from outside idempotent: the same bank notification or the same webhook cannot create two payments.
- The student's data is the minimum the route needs: no CPF, birth date or photo of the child.

## Charge status

Computed on every read (a `charge_status` view, or a single query in the repository), with `paid = sum of payments not reversed` and `today` in the `America/Sao_Paulo` time zone:

| Status | Condition |
|---|---|
| `cancelled` | `cancelled_at` is set |
| `paid` | `paid >= amount_cents` |
| `overdue` | `paid < amount_cents` and `today > due_date` |
| `due_soon` | `paid < amount_cents` and `due_date` between today and today + 3 days |
| `open` | any other case with `paid < amount_cents` |

"Partial" is not a status of its own: it is `paid > 0` in any unpaid status, shown as "R$ 100 de R$ 185".

**Who owes** = guardians with at least one `overdue` charge, with the outstanding total summed per guardian.

## Users, operation and RBAC

Two people share one operation. The design already treats the operation as the tenant: another van could use the system with its data isolated, without rework.

**Access by invitation only.** Signing in with Google alone grants nothing. An `admin` invites an email address with a role, and that address's first sign-in turns the invitation into a membership. An address with neither an invitation nor a membership gets 403. The first `admin` is created by a seed command.

**Roles**

| Action | admin | operator |
|---|:-:|:-:|
| See students, contracts, charges, payments and the dashboard | yes | yes |
| Create and edit guardians, schools and students | yes | yes |
| Create a contract, change its fee or due day, terminate it | yes | no |
| Adjust or cancel a charge | yes | no |
| Record a payment | yes | yes |
| Reverse a payment | yes | no |
| Invite, change the role of and remove members | yes | no |
| Set the operation's Pix key | yes | no |

**How it is enforced**

- `@nestjs/authorization`: one policy per resource, `@Can(Policy, 'action')` on each route. The package denies any route that declares no permission, so a new route starts closed.
- The role is read from the database on every request (through the membership), not from the token, so a role change takes effect immediately.
- Tenant isolation: the operation comes from the user's membership, never from an id sent by the app. A resource from another operation answers 404, not 403, so its existence is not confirmed.
- Required test per resource: a user of operation A can neither read nor change anything of operation B, and an `operator` gets 403 on `admin` actions.

## Authentication in the app

The skeleton signs in through a browser redirect and a session cookie, which is a browser flow. In the app, sign-in is native:

```
app (Android)                                   API
  | native Google Sign-In                         |
  | (@react-native-google-signin)                 |
  |   -> ID token (aud = Web client ID)           |
  |--- POST /auth/google { idToken } ------------>|
  |                                               | verifies against Google's JWKS:
  |                                               |   signature, iss, aud, exp,
  |                                               |   email_verified
  |                                               | finds the user (google_sub) or
  |                                               |   accepts a pending invitation
  |<-- { accessToken (15 min), refreshToken } ----| TokenService.issue()
  |                                               |
  | stores them in expo-secure-store              |
  |--- Authorization: Bearer <access> ----------->| JwtBearerProvider
  |--- POST /auth/token/refresh ----------------->| rotating refresh: reusing a spent
  |                                               |   token revokes its whole family
  |--- POST /auth/token/revoke ------------------>| sign-out
```

- Pieces from `@nestjs/authentication`: `JwksClient` and `JwtVerifier` for Google's ID token; `TokenService` and `JwtBearerProvider` for the API's own tokens; a `RefreshTokenStore` in Postgres (the in-memory one is not allowed in production).
- The ID token is issued for the Google project's **Web client ID** (the `aud` the API checks), even though sign-in happens in the Android app. The Android client ID only lets Google recognize the app (package name + SHA-1).
- Removed from the skeleton: the OIDC redirect routes, the session cookie, origin-based CSRF protection (no cookie, no CSRF) and the in-memory user repository.

## Architecture

Hexagonal per module, as in the skeleton: `domain/` (model, rules and ports) · `application/` (use cases) · `infrastructure/` (Drizzle, SQS, FCM) · `presentation/` (controllers, DTOs, policies).

**Modules**

| Module | Responsibility |
|---|---|
| `auth` | Google sign-in, tokens, invitations |
| `operations` | Operation, members, roles, Pix settings |
| `registry` | Guardians, schools, students |
| `contracts` | Contracts, termination, fee changes |
| `billing` | Charge generation, adjustments, cancellation, status, dashboard |
| `payments` | Recording, reversal, payment suggestions |
| `notifications` | Devices, daily digest, push through FCM |
| `messaging` | Outbox, publishing to and consuming from the queue |
| `health` | Liveness and readiness |

**Stack**

| Piece | Choice | Note |
|---|---|---|
| Database | Postgres | |
| Data access | Drizzle + `drizzle-kit` for migrations | `@nestjs/drizzle` is first-party but at 0.0.x; if it gets in the way, use Drizzle directly in a provider |
| Validation | Zod with Nest 12's `StandardSchemaValidationPipe` | The same schema feeds the OpenAPI document |
| Authorization | `@nestjs/authorization` (0.1.x) | |
| Outbox | `@nestjs/outbox` with `PostgresOutboxStore` through `fromDrizzle` (0.1.x) | |
| HTTP idempotency | `@nestjs/idempotency` (0.0.x) | On payment recording |
| Queue | AWS SQS, ElasticMQ locally | Through `@aws-sdk/client-sqs`, behind a port |
| Push | Firebase Cloud Messaging through `firebase-admin` | |

The Nest 12 first-party packages at 0.x are new: each one sits behind a domain port, so it can be replaced without touching the rules.

## Queue and events

The volume doesn't need a queue. It is here to learn it, and for the one place where it is the right pattern: receiving something from outside (a Pix webhook, a suggestion from Android), answering fast and processing later, with retries.

**Why an outbox.** "Save the payment and publish the event" are two writes to different systems. If the process dies between them, the event is lost, or it goes out without the payment existing. With the outbox, the event is written in the same transaction as the payment, and a relay publishes it after the commit, with retries and a dead-letter table.

```
use case ── Postgres transaction ─┬─ INSERT payments
                                  └─ outbox.add(tx, payment.registered)
                                       │
                        relay (after commit, with retries)
                                       │
                                       v
                                  SQS standard ── DLQ (after 5 attempts)
                                       │
                                  worker (20 s long polling)
                                       │
                      idempotent handler (the outbox inbox deduplicates)
                                       │
                                       v
                                 FCM (push)
```

**Messages**

| Topic | Published by | Consumed by |
|---|---|---|
| `charges.generate-due` | daily trigger | generates the missing charges (see [Scheduled jobs](#scheduled-jobs)) |
| `notifications.daily-digest` | daily trigger | builds and sends the digest to each member |
| `payment.registered` | recording a payment | push to the operation's other members |
| `payment.suggested` | suggestion from Android | matches a charge and asks for confirmation by push |
| `pix.received` | PSP webhook (optional phase) | automatic settlement |

**Port.** The domain only knows `MessagePublisher` and `MessageConsumer`. Adapters: SQS in production, ElasticMQ (SQS-compatible) in `docker-compose`, and in memory for tests.

**Worker.** The same code as the API with another entry point (`dist/worker.js`) that only consumes the queue. On a small host it can run inside the API process, switched on by an environment variable.

## Scheduled jobs

The clock lives outside the API process, so a restart or a scaled-out deployment never runs the job twice or skips it:

- A Kubernetes `CronJob` in the cluster calls `POST /internal/daily-tick` every day at 7:00 Brasília time (`timeZone: America/Sao_Paulo`), with a secret in a header.
- The route only enqueues `charges.generate-due` and `notifications.daily-digest` and answers 202.
- Outside Kubernetes (a host that sleeps, for instance), a scheduled GitHub Actions workflow or cron-job.org calls the same route.

**Failure-proof charge generation**

- For each active contract, it generates **every** missing reference month from the start month up to the current one, not only the current month. If the trigger fails for a week, the next run catches up on its own.
- Each charge is inserted with `INSERT ... ON CONFLICT (contract_id, reference_month) DO NOTHING`. Running it twice, or on two instances at once, gives the same result. The database's unique constraint handles concurrency, with no lock and no "already ran" flag.
- The app also triggers generation when it opens the dashboard, through the same idempotent path, so the data is right even without the trigger.

## Push notifications

Recipients: the devices of the operation's members. Parents receive nothing.

| Push | When | To whom | Grouping |
|---|---|---|---|
| Daily digest | Once a day, at 8:00 | Every member | A single push: "2 due by Friday, 4 overdue (R$ 740)". Not sent when there is nothing to report. |
| Payment recorded | Immediately | The **other** members (whoever recorded it gets nothing) | Same Android `tag` per type: a new push replaces the previous one in the tray instead of stacking |
| Possible payment | Immediately, when a suggestion arrives from Android or a PSP | Every member | One per payment, with a "confirm" action |

**Rules**

- The digest stores no "already notified" flag: it is recomputed from the charges' status. Once paid, a charge disappears from the next digest.
- Tapping a push opens the right screen (deep link to the overdue list or to the payment).
- An FCM token that comes back invalid on send is deleted from `devices`, so the list doesn't fill with dead devices.
- The app registers its token on sign-in and whenever FCM rotates it (`POST /devices`).

## Pix

**Phase 1: static copy-and-paste code (free).** With the operation's Pix key, the outstanding amount and the receiver's name and city, the API builds the charge's BR Code (the Central Bank's EMV standard). The app shows the QR code and the copy-and-paste text to share. The money lands in the usual account and settlement is manual: nothing tells the system the Pix arrived.

**Phase 2: suggestions from the bank notification (free, Android only).** A `NotificationListenerService` in the app reads notifications from **a fixed list** of bank apps ("Pix recebido de MARIA SILVA R$ 185,00").

- The app extracts only the amount, the payer's name and the time. The full text never leaves the device.
- It sends that to `POST /payments/suggestions` with an `external_id` (a hash of the notification), which deduplicates the same notification.
- The API matches the suggestion to an open charge by the guardian's normalized name and an amount equal to the outstanding balance.
- The suggestion produces a "possible payment: confirm?" push. **It never settles anything on its own.** Banks change the notification text whenever they like, and siblings with the same fee are ambiguous.

**Optional phase: PSP with a webhook (paid).** A dynamic Pix charge with `txid` = the charge id. The PSP calls `POST /webhooks/pix/:psp`; the API checks the signature, enqueues the message and answers 200; the worker settles the charge by `txid`. Efí, Asaas and Mercado Pago offer this, but they charge per Pix received (some with a monthly free quota). Check before choosing.

All three phases go through the same "payment received" use case. Changing where the payment comes from doesn't touch the rules.

## API

Prefix `/api/v1`, except `health` and the internal routes. Every route needs a token unless marked public. Dynamic parameters always go at the end of the path.

| Method and route | Role | Description |
|---|---|---|
| `POST /auth/google` | public | Exchanges a Google ID token for the API's tokens |
| `POST /auth/token/refresh` | public | New token pair |
| `POST /auth/token/revoke` | public | Sign-out |
| `GET /me` | member | User, operation and role |
| `GET /operation/members` | member | Members |
| `POST /operation/invitations` | admin | Invites an email address with a role |
| `PATCH /operation/members/role/:id` | admin | Changes a member's role |
| `DELETE /operation/members/:id` | admin | Removes a member |
| `PUT /operation/pix` | admin | Pix key, receiver name and city |
| `GET, POST /guardians` · `GET, PATCH /guardians/:id` | member | Guardians |
| `GET, POST /schools` · `PATCH /schools/:id` | member | Schools |
| `GET, POST /students` · `GET, PATCH /students/:id` | member | Students (filter by school and period) |
| `POST /contracts` | admin | Creates a contract (optional first-month amount) |
| `PATCH /contracts/:id` | admin | Changes the fee or due day (applies to the next charges) |
| `POST /contracts/termination/:id` | admin | Terminates it at the end month |
| `GET /charges` | member | Filters: status, reference month, guardian, school |
| `PATCH /charges/amount/:id` | admin | Adjusts the amount, with a reason |
| `POST /charges/cancellation/:id` | admin | Cancels, with a reason |
| `POST /charges/generation` | member | Generates the missing reference months (idempotent) |
| `GET /charges/pix/:id` | member | The charge's BR Code and QR code (phase 1) |
| `POST /payments` | member | Records a payment (`Idempotency-Key`) |
| `POST /payments/reversal/:id` | admin | Reverses, with a reason |
| `GET /payments` | member | History with filters |
| `POST /payments/suggestions` | member | Suggestion from Android (phase 2) |
| `POST /payments/suggestions/confirmation/:id` | member | Confirms a suggestion as a payment |
| `GET /dashboard` | member | Due this month, received, overdue, who owes |
| `POST /devices` · `DELETE /devices` | member | Registers or removes an FCM token |
| `POST /internal/daily-tick` | secret | Trigger for the external scheduler |
| `POST /webhooks/pix/:psp` | signature | PSP webhook (optional phase) |
| `GET /health` · `GET /health/readiness` | public | Liveness and readiness (database and queue) |

The OpenAPI document generated by Nest is the contract with the app: the mobile repository generates its TypeScript client from it. Renaming a field here breaks the build there, instead of becoming `undefined` in production.

## Sharing types with the app

The two repositories share one contract: **the OpenAPI document this API generates**. Types are never copied by hand, and there is no shared code package.

```
schoolvan-api                                         schoolvan-app
  zod schemas on routes                                 
     │ (Nest 12 Standard Schema)                        
     v                                                  
  openapi.json  ── committed, checked in CI ──┐         
                                              │         
  GitHub Release vX.Y.Z  ── openapi.json ─────┼──────>  npm run api:generate -- vX.Y.Z
                                              │           openapi-typescript -> src/api/schema.d.ts
                                              │           openapi-fetch client typed by it
                                              │         
  PR check: oasdiff breaking (old vs new) ────┘           tsc fails where the app uses
                                                          something that changed
```

**On the API side**

- Request and response shapes are zod schemas on the routes. The same schema validates the input and produces the OpenAPI document, so the document cannot lie about what the API accepts.
- `npm run openapi:export` writes `openapi.json` without starting the server, and the file is committed. CI regenerates it and fails if it differs from the committed one (`git diff --exit-code openapi.json`), so the committed contract is always the real one.
- On every pull request, `oasdiff breaking` (free, open source) compares the document with the one on `main` and fails on a breaking change: a removed field, a type change, a new required field. A breaking change needs a new major version of the API.
- Every release attaches `openapi.json` to its GitHub Release.

**On the app side**

- `npm run api:generate -- <version>` downloads that release's `openapi.json` and regenerates `src/api/schema.d.ts` with `openapi-typescript`. The app pins the API version it was built against.
- `openapi-fetch` takes the generated `paths` type, so the route, parameters, body and response of every call are checked by `tsc`.
- Updating the API version in the app is a deliberate commit: the diff of `schema.d.ts` shows exactly what changed.

**Options considered and dropped**

| Option | Why not |
|---|---|
| Shared npm package of types or zod schemas (GitHub Packages) | A third thing to version and publish, and the app would depend on server code. The OpenAPI document already carries the types. |
| Git submodule with shared code | Breaks easily, and nobody remembers to update it. |
| tRPC or ts-rest | Needs the contract as shared TypeScript code in both repositories, which brings back the shared package. |
| Sidecar | A sidecar is a deployment pattern (a container beside the app in the same pod), not a way to share types. It is used here for telemetry (see [Containers and deployment](#containers-and-deployment)). |

Later, `orval` can generate zod schemas from the same document, so the app's forms validate with the API's rules (lengths, formats, enums) before sending.

## Observability

Inherited from the skeleton: OpenTelemetry traces over OTLP, Prometheus metrics on port 9464, and pino JSON logs with `trace_id`. Free destination: **Grafana Cloud free tier**, which takes OTLP directly (traces, metrics and logs) within the plan's quotas.

**Business metrics**

- `charges_generated_total`
- `payments_registered_total{origin}`
- `payments_reversed_total`
- `push_sent_total{type,result}`
- `queue_messages_total{topic,result}`
- `daily_tick_last_success_timestamp`

**Alerts to Slack**

Grafana Cloud alert rules notify a Slack channel through Slack's own contact point (free on both sides: Grafana Cloud free tier, Slack free workspace with an incoming webhook). Both people get them on their phones through the Slack app.

Alerts fire on **symptoms**, not on every logged error. One alert per exception becomes noise within a week, and then nobody reads the channel.

| Alert | Condition | Severity |
|---|---|---|
| API down | `/health` probe failing for 3 minutes | critical |
| Error rate | 5xx above 5% of requests for 10 minutes | critical |
| Daily tick missing | `daily_tick_last_success_timestamp` older than 26 hours | warning |
| Dead letters | Any message in the DLQ | warning |
| Push failing | Push failures above 20% for 30 minutes | warning |
| Pods restarting | A pod restarted more than 3 times in 15 minutes | warning |
| Free tier close to the limit | Grafana Cloud usage, SQS requests or A1 resources above 80% of the free allowance | warning |

- Each alert links to its Grafana dashboard and includes the `trace_id` when there is one, so the trace is one click away.
- Grouping and repeat interval are set on the notification policy: one message per alert while it fires, a reminder every 4 hours, and a "resolved" message.
- No personal data in alert text (no names, phones, addresses).
- **CI/CD failures** on `main` (failed deploy, failed `rollout status`, a scanner blocking the image) go to the same channel from GitHub Actions, using the Slack webhook stored as a secret. Pull request failures stay on GitHub: they are the author's, not an incident.
- Alert rules live in the repository (Grafana's Terraform provider or provisioning files), not clicked into the console.

**End-to-end traces.** The trace context travels in the SQS message attributes, and the worker continues the same trace. A payment shows up from the `POST` all the way to the push.

**Logs without personal data.** Names, phone numbers and addresses of students and guardians never go to the logs. Ids do.

**Collector.** In the cluster, the pods don't talk to Grafana Cloud directly: they export OTLP to a Grafana Alloy collector (one per node, as a `DaemonSet`), which batches, drops what is not needed and forwards with the Grafana Cloud credentials. The app holds no observability credentials. Locally, `docker compose` keeps Jaeger.

## Containers and deployment

**Which platform, and why**

Every option was checked for something that stays free after the trial ends:

| Platform | Free? | Decision |
|---|---|---|
| **Oracle Cloud OKE** (Basic cluster) + Ampere A1 nodes | Yes. The Basic cluster's control plane has no fee, and A1 nodes fit the Always Free allowance if sized within it. | **Chosen.** Real Kubernetes, managed control plane, for free. |
| Google GKE | No. The free tier is a monthly credit that covers only the management fee of one zonal cluster; nodes are billed at Compute Engine rates. | Out. |
| AWS ECS Fargate | No. There is no permanent Fargate allowance; new accounts get trial credits that expire. | Optional study module in Terraform, applied only while credits last, then destroyed. |

Sources: [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm), [OKE on Arm nodes](https://docs.oracle.com/iaas/Content/ContEng/Tasks/contengrunningarmnodes.htm), [GKE pricing](https://cloud.google.com/anthos/pricing), [AWS Free Tier credits](https://aws.amazon.com/about-aws/whats-new/2025/07/aws-free-tier-credits-month-free-plan), [AWS Free Tier FAQ](https://aws.amazon.com/free/faqs/). Check the current A1 allowance before sizing nodes: going over it gets the A1 instances disabled.

**Docker**

- One image for the API and the worker. The entry point picks the role (`dist/main.js` or `dist/worker.js`).
- Multi-stage, non-root, Node 24 Alpine, healthcheck on `/health` (inherited from the skeleton).
- Built for **`linux/arm64` and `linux/amd64`** with `docker buildx`: A1 nodes are ARM, Fargate and most laptops are x86.
- Images go to **GitHub Container Registry** (`ghcr.io/zguimiranda/schoolvan-api`), tagged with the commit SHA and the release version.
- Locally, `docker compose` runs the API, the worker, Postgres, ElasticMQ and Jaeger.

**Kubernetes (OKE)**

```
namespace schoolvan
  Deployment api        2 replicas, readiness on /health/readiness, liveness on /health
  Deployment worker     1 replica, consumes SQS
  CronJob daily-tick    07:00 America/Sao_Paulo, calls the api Service with the internal secret
  Service api           ClusterIP
  Ingress               ingress-nginx behind the OCI flexible load balancer
  Certificate           cert-manager + Let's Encrypt (free TLS)
  Secret                database URL, SQS credentials, Google client id, FCM key, internal secret
  DaemonSet alloy       OTLP collector, forwards to Grafana Cloud
```

- Manifests live in `deploy/k8s/` as Kustomize (a base plus a `prod` overlay). No Helm chart: there is one app and one environment.
- Resource requests and limits on every container, sized to fit the free nodes. Anti-affinity spreads the two API replicas across nodes.
- Database migrations run as a `Job` before the new version rolls out, never at application start.
- HTTPS is required: Android blocks plain HTTP in release builds. A free hostname (a DuckDNS subdomain, for instance) plus cert-manager covers it without buying a domain.

## CI/CD, code quality and security scanning

**Pipeline platform**

| Platform | Free? | Decision |
|---|---|---|
| **GitHub Actions** | Yes: unlimited minutes on public repositories, a monthly minute quota on private ones | **Chosen.** The code is already on GitHub, and every tool below has an official action. |
| Azure DevOps Pipelines | Partly: one Microsoft-hosted job (1,800 min/month) for private projects, granted only on request after a manual review that can take days; or one free self-hosted agent | Optional mirror (`azure-pipelines.yml`) for study, running the same npm scripts. |

The pipeline files only orchestrate. Every step is an npm script (`npm run ci:verify`, `ci:security`, `ci:image`, ...), so GitHub Actions and Azure DevOps run the same commands and cannot drift apart, and every step also runs on a laptop.

**Stages**

```
pull request
  verify     lint ─ typecheck ─ tests + coverage (80% floor)
  contract   openapi.json up to date ─ oasdiff breaking against main
  quality    SonarQube Cloud analysis + quality gate (coverage from lcov)
  security   Semgrep (SAST) ─ Trivy fs (dependencies, secrets, Terraform and Kubernetes misconfig) ─ gitleaks
  infra      terraform fmt + validate ─ terraform plan posted on the PR

main
  everything above
  image      buildx arm64+amd64 ─ Trivy image scan (fails on HIGH/CRITICAL) ─ push to GHCR
  deploy     migration Job ─ kustomize set image ─ kubectl apply ─ rollout status

release tag
  attach openapi.json to the GitHub Release
```

**Code quality: SonarQube Cloud**

- Free for public repositories with no size limit, and free for private ones up to 50k lines of code, which this project stays well under. Sources: [free tier announcement](https://www.sonarsource.com/blog/the-new-sonarqube-free-tier-is-here/), [pricing](https://www.sonarsource.com/products/sonarqube/cloud/pricing/).
- The pull request fails if the quality gate fails: new bugs, new vulnerabilities, security hotspots not reviewed, coverage on new code under 80%, or duplication on new code above the gate's limit.
- Coverage comes from the Vitest `lcov` report. Generated code (`openapi.json`, migrations) is excluded from analysis.
- Self-hosting SonarQube Community Build on the cluster is possible, but it needs more memory than the free nodes can spare next to the app. The cloud service is the better fit.

**Security scanning: Veracode replaced by free tools**

Veracode has no free scanning plan (pricing is by quote; the only free offering is training), so it is not used. Sources: [CostBench](https://costbench.com/software/devsecops/veracode/free-plan/), [Capterra](https://www.capterra.com/p/227778/Veracode/). The same categories are covered by free tools:

| What Veracode would cover | Free tool here | Fails the build on |
|---|---|---|
| Static analysis (SAST) | Semgrep Community Edition (TypeScript and Node rules), plus SonarQube's security rules | Any finding of severity ERROR |
| Dependencies (SCA) | Trivy filesystem scan, Dependabot alerts and update PRs | HIGH or CRITICAL with a fix available |
| Container image | Trivy image scan | HIGH or CRITICAL with a fix available |
| Infrastructure as code | Trivy config scan on `infra/` and `deploy/` | HIGH or CRITICAL misconfiguration |
| Secrets in code and history | gitleaks | Any finding |
| CodeQL | GitHub CodeQL | Only if the repository is public: on private repositories it needs a paid GitHub plan |

- Exceptions go in versioned ignore files (`.trivyignore`, `.semgrepignore`, `.gitleaks.toml`), each entry with a reason and an expiry date. A finding is never silenced in the pipeline itself.
- If a Veracode license ever becomes available, it slots into the same `security` stage as one more step (Veracode Pipeline Scan), with nothing else changing.

**Deploy**

- Secrets come from GitHub Actions secrets and are written to Kubernetes as `Secret`s by the pipeline; nothing secret is committed.
- A failed `rollout status` fails the pipeline, and `kubectl rollout undo` is the rollback.
- `main` is protected: merging needs the pull request checks green, including the SonarQube quality gate.

## Infrastructure as code (Terraform)

```
infra/
  bootstrap/        the Object Storage bucket for Terraform state (applied once, by hand)
  oci/              VCN, subnets, security lists, OKE Basic cluster, A1 node pool
  aws/              SQS queues + DLQs, IAM user scoped to them, US$ 1 budget alarm
  aws-ecs-fargate/  optional study module: ECS cluster, task definition, service
  modules/          pieces shared between stacks
```

- **State** lives in OCI Object Storage through its S3-compatible API (free within the Always Free storage), with versioning on.
- **Providers:** `oracle/oci` and `hashicorp/aws`. Neon and Grafana Cloud also have Terraform providers and can be added once their setup stabilizes.
- **Least privilege:** the IAM user the app uses can only send, receive and delete messages on its own queues. The CI deploy key can only manage the cluster's namespace.
- **Plan on every pull request, apply by hand** (or on `main` once it is trusted): `terraform plan` output goes into the PR so infrastructure changes are reviewed like code.
- **Cost guardrails:** an AWS budget alarm at US$ 1. The A1 node pool is sized below the Always Free allowance, and the node shape and count live in variables with validation, so a typo cannot ask for a paid size.
- **The Fargate module** reuses the same image and the same SQS stack. Apply it with `terraform apply` while the trial credits last, and `terraform destroy` when done.

## Free infrastructure

Free-tier limits and terms change. Check them when setting things up.

| Piece | Option | Watch out for |
|---|---|---|
| Kubernetes | Oracle Cloud OKE Basic + Ampere A1 nodes | Stay within the A1 Always Free allowance. The Enhanced cluster tier is paid. |
| Load balancer | OCI flexible load balancer, minimum bandwidth | Always Free covers one small load balancer. Check the current limit. |
| Container images | GitHub Container Registry | Free for public images; private ones count against the package storage quota |
| Terraform state | OCI Object Storage (S3-compatible) | Within the Always Free storage |
| TLS and hostname | cert-manager + Let's Encrypt, DuckDNS subdomain | Let's Encrypt rate limits; DuckDNS needs a token refresh |
| Postgres | Neon free or Supabase free | Supabase pauses the project after days without use |
| Queue | AWS SQS | 1 million requests a month in the permanent free tier. 20 s long polling spends about 130 thousand a month per consumer. The AWS account needs a card: set a US$ 1 budget alarm. |
| Local queue | ElasticMQ in `docker-compose` | Speaks the SQS API |
| Push | Firebase Cloud Messaging | Free |
| Sign-in | Google Identity | Free |
| Observability | Grafana Cloud free | Monthly quotas for series, logs and traces |
| CI/CD | GitHub Actions | Free minutes for private repositories are limited; ARM builds under QEMU are slow, so cache layers |
| CI/CD mirror (optional) | Azure DevOps Pipelines | The free hosted job for private projects is granted on request, after days; a free self-hosted agent works meanwhile |
| Code quality | SonarQube Cloud | Free up to 50k lines of code on private repositories, unlimited on public ones |
| Security scanning | Semgrep CE, Trivy, gitleaks, Dependabot | Free. CodeQL is free only on public repositories. |
| Alerts | Slack free workspace (incoming webhook) | Free plan keeps 90 days of message history |
| Backup | Daily `pg_dump` from GitHub Actions, encrypted (`age`), stored outside the database provider | A free database plan is not a backup |
| APK | `eas build --local` or `npx expo run:android` | Doesn't spend the cloud build quota |
| ECS Fargate (optional) | AWS trial credits | Not free after the credits: destroy it when done |

## Security and privacy (LGPD)

- **Children's data.** A child's name, school, period and address together say where the child is at each hour. Only the operation's members see them, and no public route exposes them.
- **Data minimization.** No CPF, birth date or photo of the student. From the guardian, only name and phone, and optionally email.
- **Isolation.** Every query filters by the user's operation, with an A×B test per resource.
- **Tokens on the device.** In `expo-secure-store`, never in AsyncStorage.
- **Access.** By invitation only. A Google sign-in without an invitation gets 403.
- **Internal routes.** `/internal/*` requires a secret header. Webhooks check the PSP's signature.
- **Logs.** No personal data, no tokens, no query strings (inherited from the skeleton).
- **Students who leave.** A terminated contract keeps its financial history. The student's address can be erased (anonymized) after a period still to be defined, without losing charges and payments.
- **Backups.** Encrypted and kept outside the database provider.

## Tests

Vitest, with a coverage floor of 80% on all four metrics (inherited). Cases that must exist:

**Rules**

- Due day 31 in February, in April and in a leap year.
- First month with an agreed amount and without one (full fee).
- Start date after the due day (BR-14).
- A fee change doesn't alter charges already generated.
- Termination stops generation.

**Generation**

- Running twice does not duplicate.
- Two concurrent runs produce one charge per reference month.
- A trigger stopped for a month: the next run generates what was missed.

**Status**

- Paid, partial, due soon, overdue, cancelled and reversed, with the São Paulo time zone rolling the day over.

**Payments**

- A payment above the balance gets 422.
- A repeated `Idempotency-Key` does not duplicate.
- A reversal puts the charge back to open.

**Authorization**

- The full role matrix.
- Operation A cannot reach operation B.
- An email without an invitation gets 403.

**Messaging**

- Payment and event in the same transaction: if one fails, neither is saved.
- A message delivered twice produces one push.

**Auth**

- The `POST /auth/google` flow against a fake Google (the skeleton already has one in `test/support/fake-google.ts`).
- A reused refresh token revokes its family.

## Roadmap

| Phase | Delivers |
|---|---|
| **0. Base** | Postgres + Drizzle + migrations. Mobile auth (`POST /auth/google`, bearer and refresh with a Postgres store). Operation, members, invitations, roles. Removes the cookie session and the in-memory stores. Seed for the first admin. `openapi:export` and the CI contract checks. |
| **1. Delivery** | Terraform (state bucket, OCI network, OKE + A1 node pool, SQS), multi-arch image on GHCR, Kustomize manifests, ingress with TLS, Alloy collector. GitHub Actions with SonarQube Cloud quality gate, Semgrep, Trivy and gitleaks, deploying `main`. Deployed this early so every later phase ships to a real cluster through the full pipeline. |
| **2. Registry** | Guardians, schools, students, contracts (with an agreed first month and termination). |
| **3. Charges** | Idempotent generation that catches up on missed months, computed status, adjustment and cancellation, dashboard. |
| **4. Payments** | Manual recording with `Idempotency-Key`, reversal, history. |
| **5. Events and push** | Outbox, SQS (ElasticMQ locally), worker, FCM, daily `CronJob`, daily digest, payment push to the other members. |
| **6. Static Pix** | BR Code and QR code per charge. |
| **7. Android suggestions** | `POST /payments/suggestions`, matching to a charge, confirmation by push. |
| **8. PSP (optional, paid)** | Signed webhook, automatic settlement by `txid`. |
| **Side quest (optional, credits)** | The ECS Fargate Terraform module, applied while AWS trial credits last, then destroyed. |
| **Side quest (optional)** | `azure-pipelines.yml` mirroring the GitHub Actions stages through the same npm scripts. |

The app follows the same phases in its own repository.

## Open decisions

- **A1 node sizing:** confirm the current Always Free allowance and split it between the nodes (two nodes is the starting assumption).
- **Hostname:** DuckDNS or another free subdomain, or a cheap domain if one ever appears.
- **Apply on merge:** `terraform apply` by hand at first; automate on `main` once the plans are trusted.
- **Repository visibility:** public unlocks CodeQL and unlimited Actions minutes; private keeps the code closed but caps both. No personal data lives in the code either way.
- **"Due soon" window:** 3 days is assumed.
- **Digest time:** 8:00 is assumed.
- **Leaving mid-month:** covered by the amount adjustment (BR-15). Confirm it is enough.
- **When to anonymize** the address of a student who left.
- **PSP**, if phase 7 happens.
- **Nest 0.x packages** (`drizzle`, `outbox`, `authorization`, `idempotency`): keep them, or replace one with our own implementation behind the same port if it gets stuck.

## Running locally

What runs today is the skeleton. The compose file gains Postgres, ElasticMQ and the worker in phase 0; `infra/` and `deploy/` arrive in phase 1.

```bash
cp .env.example .env    # fill GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET
npm install
npm run start:dev       # http://localhost:3000, Swagger at /docs
npm test                # unit and e2e tests, no infrastructure needed
npm run test:cov        # 80% floor
npm run lint
docker compose up --build   # API + Jaeger (http://localhost:16686)
```

The OpenTelemetry instrumentation loads with `node --import ./dist/instrumentation.js`, already wired into the scripts and the Dockerfile.
