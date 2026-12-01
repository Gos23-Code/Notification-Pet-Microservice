@AGENTS.md

# Project notes

## What this is
Next.js microservice that consumes domain events from several other
microservices via Google Cloud Pub/Sub (pull subscriptions) and writes rows
into a Supabase `notifications` table. No real UI — `instrumentation.ts`
starts the subscriber once per process on boot (`register()`), independent of
any HTTP request.

## Architecture
- `src/infrastructure/messaging/pubsub/DomainEventsSubscriber.ts` — one
  listener per subscription name in `PUBSUB_SUBSCRIPTIONS` (comma-separated
  env var). Normalizes whatever shape the raw message has (see below), looks
  up a handler in `eventRegistry` by `eventType`, and inserts a notification.
- `src/infrastructure/messaging/pubsub/eventHandlers/*.handlers.ts` — one file
  per emitting microservice (`userEvents`, `petEvents`, `calendarEvents`,
  `medicalPetEvents`), each exporting an `EventRegistry` (`eventType ->
  handler`). Combined in `eventHandlers/index.ts`.
- Adding a new emitting microservice/event: create the Pub/Sub subscription in
  GCP, add its name to `PUBSUB_SUBSCRIPTIONS`, add a handlers file, register it
  in `index.ts`. The subscriber itself never needs to change.

## Message shape is NOT consistent across microservices
Different emitters publish differently-shaped JSON — never assume the shape,
confirm it from a real message before writing a handler:
- **calendar**: wraps fields in `payload`, has top-level `userId`.
- **pets**: sends everything flat (no `payload` wrapper), no top-level
  `userId` — uses `ownerId` instead (same value, different key).

`DomainEventsSubscriber.ts` normalizes this: `payload = raw.payload ?? raw`,
`userId = raw.userId ?? raw.ownerId ?? payload.userId ?? payload.ownerId`.
If a new emitter's events get silently discarded with "evento sin userId", the
fastest way to debug is a temporary `console.log(message.data.toString())`
right after parsing — do this *before* guessing field names.

## Known eventTypes
- User: `USER_REGISTERED`, `USER_LOGIN`, `USER_LOGOUT`
- Pet: `PET_ADDED`, `PET_EDITED`, `PET_PHOTO_UPLOADED`, `PET_DOCUMENT_UPLOADED`,
  `PET_ROLE_UPDATED`, `PET_INVITATION_SENT`, `PET_INVITATION_ACCEPTED`,
  `PET_INVITATION_REJECTED`, `PET_INVITATION_RESENT`
- Calendar: `CALENDAR_PET_CREATED`, `CALENDAR_USER_CREATED`,
  `CALENDAR_EVENT_UPDATED`, `CALENDAR_EVENT_REMINDER` (payload has
  `startDate`/`endDate`/`location`, plus a *different*, category-level
  `eventType` like `VET_APPOINTMENT` — don't confuse the two)
- Medical pet: lab test, medication, surgery, treatment, vaccine, visit,
  weight events — see `medicalPetEvents.handlers.ts`

## `notification_type` DB constraint (production Supabase)
The `notifications` table's CHECK constraint only allows: `GENERAL`,
`PET_INVITATION`, `SHARED_ACCESS`, `MEDICAL`, `VACCINE_DUE`,
`VETERINARY_ALERT`. The `NotificationType` TS enum also has `APPOINTMENT`,
`MEDICATION`, `REMINDER` — **those three are not in the DB constraint** and
will throw `violates check constraint "notifications_notification_type_check"`
if ever inserted. Calendar handlers deliberately always use `GENERAL` because
of this. Don't use those three enum values without first checking/updating
the constraint.

## Local dev gotcha: no hot-reload for the subscriber
`instrumentation.ts`'s `register()` runs once per process. Editing
`DomainEventsSubscriber.ts` or any `eventHandlers/*.ts` file and relying on
Next's dev hot-reload will NOT pick up the change — the old closures keep
running. Always fully stop (Ctrl+C) and restart `npm run dev` after touching
pubsub code, or you'll be debugging stale behavior.

## Docker
`Dockerfile` is a standard 3-stage Next.js `output: standalone` build.
`client.ts` builds the Supabase client eagerly at module scope, so `next
build` needs *some* value for `NEXT_PUBLIC_SUPABASE_URL` /
`SUPABASE_SERVICE_ROLE_KEY` or it throws `supabaseUrl is required` while
tracing `/api/notifications`. The Dockerfile passes harmless placeholder
`ARG`/`ENV` values for the build stage only; real secrets come from
`docker-compose.yml`'s `env_file: .env.local` at container runtime (these are
plain `process.env` reads, not `NEXT_PUBLIC_`, so they're never inlined into
the build). Outside GCP, Pub/Sub auth needs `GOOGLE_APPLICATION_CREDENTIALS`
pointing at a mounted service-account JSON (or the host's
`gcloud auth application-default login` file) — see commented block in
`docker-compose.yml`.

## Cloud Run gotcha: pull subscriber + scale-to-zero don't mix
This service has no inbound HTTP traffic driving it (it only listens to
Pub/Sub), so Cloud Run's default `min-instances=0` + `cpu-throttling=true`
will scale it to zero / starve it of CPU between (nonexistent) requests,
silently killing the background subscriber. Symptom: it works right after a
fresh deploy/restart, then goes quiet with no further `[PubSub]` logs at all.
Fix applied: `gcloud run services update notification-microservice
--min-instances=1 --no-cpu-throttling` (costs ~$60-65/mo for always-on 1
vCPU/512MiB — not free-tier). Also needed: the Cloud Run service's runtime
service account (`<PROJECT_NUMBER>-compute@developer.gserviceaccount.com` by
default) must have `roles/pubsub.subscriber` on the project — Cloud Run's
default SA does not have this out of the box.

Longer-term alternative not yet implemented: switch from pull to **push**
subscriptions (Pub/Sub POSTs to an API route) so the service can actually
scale to zero between events and billing matches real usage.
