# notification-microservice-pubsub

Microservicio en Next.js que escucha eventos de dominio de otros microservicios
(usuarios, mascotas, calendario y Medical) a través de **Google Cloud Pub/Sub**
y guarda notificaciones en la tabla `notifications` de **Supabase**. También
expone una API HTTP para que la app móvil consulte y marque sus notificaciones.

Hay dos tipos de cliente:
- **App de dueños (myAnimaLog):** usa la API HTTP con su JWT.
- **App de clínicas (myAnimalVet):** los eventos llegan por Pub/Sub con el `veterinaryId` como destinatario.

---

## Índice

1. [Arquitectura](#arquitectura)
2. [Estructura de carpetas](#estructura-de-carpetas)
3. [Variables de entorno](#variables-de-entorno)
4. [API HTTP](#api-http)
5. [Autenticación JWT](#autenticación-jwt)
6. [Pub/Sub: suscripciones y eventos](#pubsub-suscripciones-y-eventos)
7. [Origen de la notificación (`origin_app`)](#origen-de-la-notificación-origin_app)
8. [Base de datos](#base-de-datos)
9. [Desarrollo local](#desarrollo-local)
10. [Docker](#docker)
11. [Despliegue en Cloud Run](#despliegue-en-cloud-run)
12. [Infraestructura con Terraform](#infraestructura-con-terraform)
13. [Pruebas](#pruebas)
14. [Problemas conocidos y decisiones pendientes](#problemas-conocidos-y-decisiones-pendientes)

---

## Arquitectura

Arquitectura limpia. Las dependencias apuntan hacia adentro:

```
app/api/…            → rutas HTTP (Next.js route handlers)
src/application      → casos de uso y DTOs
src/domain           → entidades, enums e interfaces (sin dependencias de infraestructura)
src/infrastructure   → adaptadores: Supabase, Pub/Sub, JWT
instrumentation.ts   → arranca el subscriber una vez por proceso (register())
```

Flujo de un evento de Pub/Sub:

```
Pub/Sub (suscripción pull)
  → DomainEventsSubscriber    normaliza el mensaje (payload, userId, ownerId, clínica)
  → eventRegistry[eventType]  handler del microservicio emisor → NotificationTemplate
  → SendNotificationUseCase   valida y crea la entidad Notification
  → NotificationRepository    inserta en Supabase (tabla notifications)
  → message.ack()             o message.nack() si falla (Pub/Sub reintenta)
```

Flujo de una petición HTTP:

```
Cliente (JWT en Authorization: Bearer)
  → route handler             requireUserId() valida el token con JWKS
  → ListNotificationsUseCase / MarkAsReadUseCase
  → NotificationRepository
```

---

## Estructura de carpetas

```
app/
  api/notifications/route.ts          GET (listar) y POST (crear)
  api/notifications/[id]/route.ts     PATCH (marcar como leída)
instrumentation.ts                    arranca el subscriber de Pub/Sub
src/
  application/
    dtos/                             SendNotificationDTO, NotificationFiltersDTO…
    use-cases/                        SendNotification, ListNotification, MarkNotification
  domain/
    entities/Notification.ts
    enums/NotificationType.ts         tipos permitidos (ver constraint en la base)
    enums/OriginApp.ts                MyAnimaLog / MyAnimaLogVet
    interfaces/INotificationRepository.ts
  infrastructure/
    auth/jwtVerifier.ts               verificación RS256 con JWKS (jose)
    auth/requireUser.ts               extrae el userId (claim sub) del Bearer token
    database/supabase/                cliente y repositorio
    messaging/pubsub/
      DomainEventsSubscriber.ts       un listener por suscripción
      PubSubClient.ts
      types.ts                        DomainEvent, NotificationTemplate, EventRegistry
      eventHandlers/
        userEvents.handlers.ts        USER_*
        petEvents.handlers.ts         PET_*
        calendarEvents.handlers.ts    CALENDAR_* y APPOINTMENT_*
        medicalPetEvents.handlers.ts  Medical (visitas, vacunas, alergias, citas…)
        index.ts                      combina todos los registros
terraform/                            temas y suscripciones de Pub/Sub (IaC)
Dockerfile, docker-compose.yml
```

---

## Variables de entorno

Copia `.env.example` a `.env.local` (local) o configúralas en Cloud Run.
**No subas `.env.local` a git.**

| Variable | Obligatoria | Descripción |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Sí | URL del proyecto Supabase. Es `NEXT_PUBLIC_*`: se incrusta en el **build** (ver [Docker](#docker)). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Sí | Clave pública de Supabase. |
| `SUPABASE_SERVICE_ROLE_KEY` | Sí | Clave de servicio (solo en runtime, nunca en el build ni en el cliente). |
| `GOOGLE_CLOUD_PROJECT` | Sí | ID del proyecto de GCP. |
| `PUBSUB_SUBSCRIPTIONS` | Sí | Suscripciones a escuchar, separadas por coma y sin espacios. Si está vacía, el subscriber no arranca. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Solo fuera de GCP | Ruta al JSON de la service account dentro del contenedor. En Cloud Run se usa ADC. |
| `JWT_JWKS_URL` | Sí | `https://<user-service>/.well-known/jwks.json` |
| `JWT_ISSUER` | No | Por defecto `myanimalog-user-service`. |
| `JWT_AUDIENCE` | No | Por defecto `myanimalog-api`. |

Valor actual de `PUBSUB_SUBSCRIPTIONS` (las que tienen handler):

```
sub-notificaciones-login, sub-notificaciones-logout, sub-notificaciones-usuario,
sub-notificaciones-mascota, sub-notificaciones-mascota-editada, sub-notificaciones-foto-cargada,
sub-notificaciones-documento-cargado, sub-notificaciones-rol-actualizado,
sub-notificaciones-invitacion-enviada, sub-notificaciones-invitacion-aceptada,
sub-notificaciones-invitacion-rechazada, sub-notificaciones-invitacion-reenviada,
sub-notificaciones-calendar,
sub-notificaciones-visits, sub-notificaciones-vaccine, sub-notificaciones-treatments,
sub-notificaciones-surgery, sub-notificaciones-lab-test, sub-notificaciones-medications,
sub-notificaciones-weight, sub-notificaciones-allergies, sub-notificaciones-clinical-profile,
sub-notificaciones-dewormings, sub-notificaciones-veterinary-appointments
```

---

## API HTTP

Base: `http://localhost:3002` en local, o la URL de Cloud Run.

Todas las rutas de lectura y modificación exigen `Authorization: Bearer <JWT>`.
El JWT lo emite el servicio User. Sin token o con token inválido, responde `401`.

### `GET /api/notifications`

Lista las notificaciones del **dueño del token** (claim `sub`). No acepta `userId` en la URL.

Query params opcionales:

| Param | Ejemplo | Descripción |
|---|---|---|
| `type` | `MEDICAL` | Filtra por tipo de notificación. |
| `read` | `false` | `true` o `false`. |
| `startDate`, `endDate` | `2026-11-01` | Rango sobre `send_at`. |
| `limit` | `20` | Tamaño de página. |
| `page` | `2` | Página (empieza en 1). |

Respuesta `200`:

```json
{ "success": true, "count": 2, "notifications": [ { "id": "…", "title": "…", "origin_app": "MyAnimaLog", "…": "…" } ] }
```

### `PATCH /api/notifications/{id}`

Marca la notificación como leída. El dueño sale del token, no del body.

- `401`: token ausente o inválido.
- `403`: la notificación no es del dueño del token.
- `404`: no existe.

### `POST /api/notifications`

Crea una notificación manualmente. Lo usan servicios internos.

Body:

```json
{
  "userId": "uuid del destinatario",
  "title": "Texto corto",
  "message": "Texto",
  "type": "GENERAL",
  "sendAt": "2026-12-01T10:00:00.000Z",
  "originApp": "MyAnimaLogVet"
}
```

- `originApp` es opcional. Si viene, debe ser `MyAnimaLog` o `MyAnimaLogVet`; si no, responde `400`.
- `type` debe ser uno de los valores de `NotificationType` (ver [Base de datos](#base-de-datos)).

> ⚠️ **Este endpoint no exige autenticación.** Ver [Problemas conocidos](#problemas-conocidos-y-decisiones-pendientes).

---

## Autenticación JWT

- Algoritmo: **RS256**. Las llaves públicas vienen de `JWT_JWKS_URL`; `jose` las cachea y refresca cuando llega un `kid` desconocido.
- Se validan `iss`, `aud` y la firma. Se exige `sub`.
- El `sub` es el `userId` del dueño. Los tokens de clínica (`ctx = VETERINARY`) traen el id de la clínica en `vet_id`.

Implementación: `src/infrastructure/auth/jwtVerifier.ts` y `requireUser.ts`.

---

## Pub/Sub: suscripciones y eventos

Todas las suscripciones son **pull** con `ackDeadline` de 10 s. Un listener por suscripción; todos apuntan al mismo `eventRegistry`.

### Formas de mensaje

Cada emisor manda una forma distinta. `DomainEventsSubscriber` normaliza:

- `payload = raw.payload ?? raw`
- `userId = raw.userId ?? raw.ownerId ?? payload.userId ?? payload.ownerId`
- Si es un evento `APPOINTMENT_*` sin `userId`, el destinatario es la clínica y se usa `metadata.veterinaryId` (o `payload.veterinaryId`).
- Si no hay destinatario, el mensaje se descarta con `ack` y un log `evento sin userId`.
- Si no hay handler para el `eventType`, se descarta con `ack` y un log `sin handler registrado`.

### Eventos por emisor

**Usuarios** (`userEvents.handlers.ts`): `USER_REGISTERED`, `USER_LOGIN`, `USER_LOGOUT`.

**Mascotas** (`petEvents.handlers.ts`): `PET_ADDED`, `PET_EDITED`, `PET_PHOTO_UPLOADED`, `PET_DOCUMENT_UPLOADED`, `PET_ROLE_UPDATED`, `PET_INVITATION_SENT`, `PET_INVITATION_ACCEPTED`, `PET_INVITATION_REJECTED`, `PET_INVITATION_RESENT`.

**Calendario** (`calendarEvents.handlers.ts`):
- Eventos de calendario: `CALENDAR_PET_CREATED`, `CALENDAR_USER_CREATED`, `CALENDAR_EVENT_UPDATED`, `CALENDAR_EVENT_REMINDER`. Tema `calendar-event`, suscripción `sub-notificaciones-calendar`.
- Citas veterinarias: `APPOINTMENT_REQUESTED`, `APPOINTMENT_CONFIRMED`, `APPOINTMENT_REJECTED`, `APPOINTMENT_CANCELLED`, `APPOINTMENT_RESCHEDULED`, `APPOINTMENT_COMPLETED`, `APPOINTMENT_REMINDER`. Tema `veterinary-appointments`, suscripción `sub-notificaciones-veterinary-appointments`. Todas van con tipo `GENERAL` por el constraint de la base.

**Medical** (`medicalPetEvents.handlers.ts`). Un tema y una suscripción por dominio:

| Dominio | Tema / suscripción | Eventos |
|---|---|---|
| Visitas | `medical-pet-visits` / `sub-notificaciones-visits` | `VISIT_SCHEDULED`, `VISIT_COMPLETED`, `VISIT_UPDATED`, `VISIT_DUE_REMINDER`, `VISIT_OVERDUE_REMINDER` |
| Vacunas | `medical-pet-vaccine` / `sub-notificaciones-vaccine` | `VACCINE_APPLIED`, `VACCINE_DUE_REMINDER`, `VACCINE_OVERDUE_REMINDER`, `VACCINE_UPDATED` |
| Tratamientos | `medical-pet-treatments` / `sub-notificaciones-treatments` | `TREATMENT_STARTED`, `TREATMENT_UPDATED`, `TREATMENT_COMPLETED`, `MEDICATION_ADDED` |
| Medicación | `medical-pet-medications` / `sub-notificaciones-medications` | `MEDICATION_PRESCRIBED`, `MEDICATION_ADMINISTERED`, `MEDICATION_UPDATED` |
| Cirugía | `medical-pet-surgery` / `sub-notificaciones-surgery` | `SURGERY_SCHEDULED`, `SURGERY_COMPLETED`, `SURGERY_UPDATED` |
| Laboratorio | `medical-pet-lab-test` / `sub-notificaciones-lab-test` | `LAB_TEST_CREATED`, `LAB_TEST_RESULT_UPDATED`, `LAB_TEST_IS_NORMAL_CHECKED`, `LAB_TEST_UPDATED` |
| Peso | `medical-pet-weight-record` / `sub-notificaciones-weight` | `WEIGHT_RECORDED`, `WEIGHT_UPDATED`, `WEIGHT_ALERT` |
| Alergias | `medical-pet-allergies` / `sub-notificaciones-allergies` | `ALLERGY_ADDED_BY_CLINIC`, `ALLERGY_ADDED_BY_OWNER`, `ALLERGY_CONFIRMED`, `ALLERGY_CORRECTED` |
| Perfil clínico | `medical-pet-clinical-profile` / `sub-notificaciones-clinical-profile` | `NEUTERING_CONFIRMED`, `NEUTERING_UPDATED_BY_OWNER` |
| Desparasitación | `medical-pet-dewormings` / `sub-notificaciones-dewormings` | `DEWORMING_APPLIED_BY_CLINIC`, `DEWORMING_APPLIED_BY_OWNER`, `DEWORMING_CORRECTED` |

Medical publica la versión de dueño o de clínica según quien hace la petición (token). Cada versión es un `eventType` distinto y tiene su propio `originApp`.

**Nota sobre alergias reportadas por el dueño** (`ALLERGY_ADDED_BY_OWNER`): el destinatario real son las clínicas con acceso a la mascota, no el dueño. Hoy el handler existe, pero el mensaje sale con `userId` del dueño y se notifica a él.

---

## Origen de la notificación (`origin_app`)

Cada notificación guarda en la columna `origin_app` la app que la originó:

| Valor | App |
|---|---|
| `MyAnimaLog` | App de dueños |
| `MyAnimaLogVet` | App de clínicas |

Asignación actual:
- **User, Pets, Calendar** (`CALENDAR_*`, citas que hace el dueño), y las versiones `…_BY_OWNER` de Medical: `MyAnimaLog`.
- **Medical** `…_BY_CLINIC` o cualquier evento con `payload.veterinaryId`: `MyAnimaLogVet`.
- **Citas**: `APPOINTMENT_CONFIRMED`, `APPOINTMENT_REJECTED` y `APPOINTMENT_COMPLETED` → `MyAnimaLogVet`. `APPOINTMENT_REQUESTED` y `APPOINTMENT_REMINDER` → `MyAnimaLog`. Cancelaciones y reprogramaciones dependen de quién es el destinatario (`recipientType`).

Las filas anteriores a este cambio pueden tener valores viejos (`user`, `pets`, `calendar`, `medical`). Ver la sección de base de datos.

---

## Base de datos

Tabla `notifications` en Supabase (campos que usa el código):

| Columna | Tipo | Notas |
|---|---|---|
| `id` | uuid | Lo genera la app. |
| `user_id` | uuid | Destinatario. Para citas de clínica, es el `veterinaryId`. |
| `title`, `message` | text | |
| `notification_type` | text | Constraint `notifications_notification_type_check`: `GENERAL`, `PET_INVITATION`, `SHARED_ACCESS`, `MEDICAL`, `VACCINE_DUE`, `VETERINARY_ALERT`. **No** usar `APPOINTMENT`, `MEDICATION` ni `REMINDER` aunque estén en el enum TS. |
| `read` | boolean | |
| `send_at` | timestamp | |
| `origin_app` | text | Constraint `notifications_origin_app_check`: `MyAnimaLog`, `MyAnimaLogVet` (o `NULL`). |
| `created_at`, `updated_at` | timestamp | |

Si cambias un constraint, actualiza también el enum y el código que lo usa.

---

## Desarrollo local

```bash
cp .env.example .env.local      # y completa los valores
npm install
npm run dev                     # http://localhost:3002
```

Puntos importantes:

- **El subscriber no se recarga en caliente.** `instrumentation.ts` corre una sola vez por proceso. Si cambias `DomainEventsSubscriber.ts` o cualquier `eventHandlers/*.ts`, detén el proceso (Ctrl+C) y vuelve a correr `npm run dev`.
- **Varios consumidores compiten por la misma suscripción.** Pub/Sub reparte los mensajes entre todos los que escuchan. Si tienes el servicio local corriendo y también el de Cloud Run, unos mensajes los procesa uno y otros el otro. Para depurar, apaga el que no estés usando.
- Para Pub/Sub fuera de GCP necesitas credenciales: `gcloud auth application-default login` o `GOOGLE_APPLICATION_CREDENTIALS`.

---

## Docker

El `Dockerfile` tiene 3 etapas (`deps`, `builder`, `runner`) con salida `standalone` de Next.js.

**Build:**

```bash
docker build --build-arg NEXT_PUBLIC_SUPABASE_URL=https://<proyecto>.supabase.co -t notification-microservice:latest .
```

> ⚠️ **Pasa siempre `--build-arg NEXT_PUBLIC_SUPABASE_URL` con la URL real.** Las variables `NEXT_PUBLIC_*` se incrustan en el build. Si no lo pasas, la imagen usa `https://placeholder.supabase.co` y el servicio no puede escribir en Supabase (`TypeError: fetch failed`). Las variables de runtime de Cloud Run **no** la reemplazan.

`SUPABASE_SERVICE_ROLE_KEY` nunca va en `ARG` ni en `ENV`. Solo se usa en runtime.

**Local con Docker Compose:**

```bash
docker compose up --build
```

Queda expuesto en `http://localhost:3002`. Para Pub/Sub fuera de GCP, descomenta en `docker-compose.yml` las líneas de `GOOGLE_APPLICATION_CREDENTIALS` y el volumen con la service account (en `./gcp/service-account.json`, ignorado por git).

Para detener: `docker compose down`.

---

## Despliegue en Cloud Run

Imagen: `docker.io/gusbeltran/notification-microservice`. Servicio: `notification-microservice`, región `us-central1`.

**Pasos:**

```bash
docker build --build-arg NEXT_PUBLIC_SUPABASE_URL=https://<proyecto>.supabase.co -t notification-microservice:latest .
docker tag notification-microservice:latest gusbeltran/notification-microservice:latest
docker push gusbeltran/notification-microservice:latest
gcloud run deploy notification-microservice --image docker.io/gusbeltran/notification-microservice@sha256:<digest> --region us-central1
```

Usa el **digest** (`@sha256:…`) y no solo `:latest`. Cloud Run pasa la imagen por `mirror.gcr.io`, que puede tardar unos minutos en tener un tag nuevo. Si falla con `Image … not found`, espera y reintenta.

**Configuración importante:**

- **Instancia mínima = 1 y CPU sin throttling.** El servicio no recibe tráfico HTTP para mantenerse vivo: sin esto, Cloud Run lo apaga y el subscriber deja de recibir mensajes.
- **La cuenta de servicio del servicio** (por defecto `<NÚMERO_PROYECTO>-compute@developer.gserviceaccount.com`) necesita `roles/pubsub.subscriber` sobre las suscripciones. Terraform lo asigna.
- **Variables de runtime:** `SUPABASE_SERVICE_ROLE_KEY`, `PUBSUB_SUBSCRIPTIONS`, `GOOGLE_CLOUD_PROJECT`, `JWT_JWKS_URL` (y las opcionales). Revísalas al desplegar.

**Verificar:**

```bash
gcloud run services logs read notification-microservice --region=us-central1 --limit=100
```

Busca `Escuchando "…"` para cada suscripción, y `✔ notificación creada` cuando llega un evento.

Si ves `eventType sin handler registrado` para un evento que sí existe en el código, la revisión que corre tiene una imagen anterior. Redespliega desde el build actual.

---

## Infraestructura con Terraform

La carpeta `terraform/` administra los temas y suscripciones de Pub/Sub que usa este servicio:

- `google_pubsub_topic` y `google_pubsub_subscription` para los temas nuevos de Medical y de citas veterinarias (`new_topics` en `variables.tf`).
- La suscripción `sub-notificaciones-calendar` sobre `calendar-event`, importada con `imports.tf` porque se creó a mano.
- Permisos `roles/pubsub.subscriber` para la cuenta del servicio de notificaciones (`notifications_service_account`).
- Permisos `roles/pubsub.publisher` opcionales por tema (`publishers`).

**Flujo:**

```bash
cd terraform
terraform init
terraform plan -out=tfplan
terraform apply tfplan
```

El state está **local** (`terraform/terraform.tfstate`, ignorado por git). Para compartirlo, crea un bucket de GCS y descomenta el bloque `backend "gcs"` en `versions.tf`.

No borres temas ni suscripciones con Terraform sin revisar el plan: borrar una suscripción pierde los mensajes que aún no se han confirmado.

---

## Pruebas

```bash
npm test                  # Jest
npm run test:coverage     # con cobertura
npm run lint
npx tsc --noEmit          # chequeo de tipos
```

Estado actual: 52 de 54 pruebas pasan. Los 2 fallos son de `src/domain/enums/__test__/NotificationType.test.ts`, que espera 7 tipos y el enum ya tiene 9. Cobertura global por debajo del umbral del 80 % porque `DomainEventsSubscriber.ts` y `PubSubClient.ts` no tienen pruebas.

Jest usa CommonJS y `jose` es solo ESM, así que los tests que importen el verificador JWT necesitan un mock.

---

## Problemas conocidos y decisiones pendientes

1. **`POST /api/notifications` no tiene autenticación.** Cualquiera puede crear notificaciones para cualquier `userId`. Hay que protegerlo con `X-Internal-Api-Key` o con un token de servicio.
2. **Clínicas y la API HTTP.** `GET` y `PATCH` usan el `sub` del token. Un token de clínica (`ctx = VETERINARY`) trae `vet_id`, y el endpoint todavía no lo usa, así que una clínica no puede leer sus notificaciones por la API.
3. **Alergias reportadas por el dueño.** Deberían llegar a las clínicas con acceso, no al dueño. Hoy van al dueño, porque no hay una lista de clínicas en este servicio.
4. **Notificaciones a clínicas sin cuenta.** Si `recipient` trae teléfono o email sin `userId` ni `veterinaryId`, el evento se descarta.
5. **Reintentos infinitos.** Si la base de datos rechaza un insert (por ejemplo, un constraint), el mensaje se reintenta indefinidamente. Conviene una dead-letter topic en las suscripciones.
6. **Filas con `origin_app` viejo.** Si la base tiene valores anteriores a `MyAnimaLog`/`MyAnimaLogVet`, actualízalos antes de activar el constraint nuevo.
7. **Dependencia de la cuenta de servicio compartida.** Cloud Run usa la cuenta compute por defecto del proyecto; si otros servicios la comparten, el permiso `subscriber` de Terraform aplica a todos ellos.

---

## Referencias

- Contratos entre microservicios: `CHANGES/CONTRATOS_COMPARTIDOS.md`.
- Cambios de Medical y Calendar: `CHANGES/MEDICAL_SERVICE_CHANGES.md`, `CHANGES/CALENDAR_EVENTS_FOR_NOTIFICATIONS.md`.
- Propuesta de `actorType` para eventos: `CHANGES/ACTOR_TYPE_EN_EVENTOS.md`.
- Documentación de Next.js: https://nextjs.org/docs
