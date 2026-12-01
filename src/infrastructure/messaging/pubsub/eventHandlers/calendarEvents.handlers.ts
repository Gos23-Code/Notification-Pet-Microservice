import { NotificationType } from '@/domain/enums/NotificationType';
import { OriginApp } from '@/domain/enums/OriginApp';
import { CalendarEventPayload, DomainEvent, EventRegistry, NotificationTemplate } from '../types';

/**
 * Eventos que publica el microservicio de CALENDARIO. Ese servicio solo
 * expone las operaciones relevantes para nosotros:
 *  - crear evento (POST separado para mascota y para usuario)
 *  - actualizar evento (un único PUT por id de evento, sirve para ambos)
 *  - recordatorio de evento (basado en reminderAt, sirve para ambos)
 *
 * El notification_type va fijo en GENERAL: el constraint de la tabla
 * `notifications` en producción no incluye 'APPOINTMENT' (solo GENERAL,
 * PET_INVITATION, SHARED_ACCESS, MEDICAL, VACCINE_DUE, VETERINARY_ALERT),
 * así que cualquier categoría de calendario (payload.eventType, ej.
 * 'VET_APPOINTMENT') cae en GENERAL en vez de arriesgar un valor no
 * permitido por la base de datos.
 */
// Agrega "— 📍 <lugar>" al mensaje cuando el evento trae ubicación
function withLocation(message: string, payload: CalendarEventPayload): string {
  // TODO(debug): quitar este log una vez confirmado el nombre real del campo
  console.log('[calendarEvents] payload recibido:', payload);
  return payload.location ? `${message} — 📍 ${payload.location}` : message;
}

function buildPetCreatedTemplate(event: DomainEvent): NotificationTemplate | null {
  const payload = event.payload as CalendarEventPayload | undefined;
  if (!payload?.title) return null;

  return {
    title: `📅 Evento agregado al calendario de mascota (${payload.petId})`,
    message: withLocation(`Cita control de ${payload.petId}: ${payload.title}`, payload),
    type: NotificationType.GENERAL,
    originApp: OriginApp.MY_ANIMALOG,
  };
}

function buildUserCreatedTemplate(event: DomainEvent): NotificationTemplate | null {
  const payload = event.payload as CalendarEventPayload | undefined;
  if (!payload?.title) return null;

  return {
    title: `📅 Evento agregado al calendario de usuario (${payload.userId})`,
    message: withLocation(`Cita control de ${payload.userId}: ${payload.title}`, payload),
    type: NotificationType.GENERAL,
    originApp: OriginApp.MY_ANIMALOG,
  };
}

function buildUpdatedTemplate(event: DomainEvent): NotificationTemplate | null {
  const payload = event.payload as CalendarEventPayload | undefined;
  if (!payload?.title) return null;

  const ownerId = payload.petId ?? payload.userId;

  return {
    title: '📅 Evento del calendario actualizado',
    message: withLocation(`Cita control de ${ownerId}: ${payload.title}`, payload),
    type: NotificationType.GENERAL,
    originApp: OriginApp.MY_ANIMALOG,
  };
}

function buildReminderTemplate(event: DomainEvent): NotificationTemplate | null {
  const payload = event.payload as CalendarEventPayload | undefined;
  if (!payload?.title) return null;

  const ownerId = payload.petId ?? payload.userId;

  return {
    title: '⏰ Recordatorio de tu calendario',
    message: withLocation(`Cita control de ${ownerId}: ${payload.title}`, payload),
    type: NotificationType.GENERAL,
    originApp: OriginApp.MY_ANIMALOG,
  };
}

// ============================================
// Citas veterinarias (tema veterinary-appointments)
// Todas van en GENERAL por el constraint de notification_type.
// ============================================
interface AppointmentPayload {
  appointmentId?: string;
  veterinaryName?: string;
  petName?: string;
  serviceName?: string;
  startsAt?: string;
  timezone?: string;
  status?: string;
  cancellationReason?: string | null;
}

function appointmentLabel(p: AppointmentPayload): string {
  return `${p.serviceName ?? 'cita'} para ${p.petName ?? 'tu mascota'} en ${p.veterinaryName ?? 'la clínica'}`;
}

function appointmentWhen(p: AppointmentPayload): string {
  if (!p.startsAt) return 'fecha pendiente';
  return new Date(p.startsAt).toLocaleString('es-CO', {
    timeZone: p.timezone ?? 'America/Bogota',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function appointmentReason(p: AppointmentPayload): string {
  return p.cancellationReason ? `. Motivo: ${p.cancellationReason}.` : '.';
}

/**
 * Quién originó la acción de la cita. El destinatario es siempre la otra parte:
 * si va a la clínica, la acción la hizo el dueño (MyAnimaLog); si va al dueño, la hizo la clínica.
 */
function appointmentOrigin(event: DomainEvent): OriginApp {
  switch (event.eventType) {
    case 'APPOINTMENT_CONFIRMED':
    case 'APPOINTMENT_REJECTED':
    case 'APPOINTMENT_COMPLETED':
      return OriginApp.MY_ANIMALVET;
    case 'APPOINTMENT_CANCELLED':
    case 'APPOINTMENT_RESCHEDULED':
      return event.recipientType === 'VETERINARY' ? OriginApp.MY_ANIMALOG : OriginApp.MY_ANIMALVET;
    default:
      // APPOINTMENT_REQUESTED (lo hace el dueño) y APPOINTMENT_REMINDER (sistema, para el dueño)
      return OriginApp.MY_ANIMALOG;
  }
}

export const calendarEventHandlers: EventRegistry = {
  CALENDAR_PET_CREATED: buildPetCreatedTemplate,
  CALENDAR_USER_CREATED: buildUserCreatedTemplate,
  CALENDAR_EVENT_UPDATED: buildUpdatedTemplate,
  CALENDAR_EVENT_REMINDER: buildReminderTemplate,

  APPOINTMENT_REQUESTED: (event) => {
    const p = (event.payload ?? {}) as AppointmentPayload;
    return {
      title: '📨 Nueva solicitud de cita',
      message: `Solicitud de ${appointmentLabel(p)} para el ${appointmentWhen(p)}. Confirma o rechaza la solicitud.`,
      type: NotificationType.GENERAL,
      originApp: appointmentOrigin(event),
    };
  },

  APPOINTMENT_CONFIRMED: (event) => {
    const p = (event.payload ?? {}) as AppointmentPayload;
    return {
      title: '✅ Cita confirmada',
      message: `Tu ${appointmentLabel(p)} fue confirmada para el ${appointmentWhen(p)}.`,
      type: NotificationType.GENERAL,
      originApp: appointmentOrigin(event),
    };
  },

  APPOINTMENT_REJECTED: (event) => {
    const p = (event.payload ?? {}) as AppointmentPayload;
    return {
      title: '❌ Cita rechazada',
      message: `Tu ${appointmentLabel(p)} del ${appointmentWhen(p)} fue rechazada${appointmentReason(p)}`,
      type: NotificationType.GENERAL,
      originApp: appointmentOrigin(event),
    };
  },

  APPOINTMENT_CANCELLED: (event) => {
    const p = (event.payload ?? {}) as AppointmentPayload;
    return {
      title: '🚫 Cita cancelada',
      message: `La ${appointmentLabel(p)} del ${appointmentWhen(p)} fue cancelada${appointmentReason(p)}`,
      type: NotificationType.GENERAL,
      originApp: appointmentOrigin(event),
    };
  },

  APPOINTMENT_RESCHEDULED: (event) => {
    const p = (event.payload ?? {}) as AppointmentPayload;
    return {
      title: '🔁 Cita reprogramada',
      message: `La ${appointmentLabel(p)} fue reprogramada para el ${appointmentWhen(p)}.`,
      type: NotificationType.GENERAL,
      originApp: appointmentOrigin(event),
    };
  },

  APPOINTMENT_COMPLETED: (event) => {
    const p = (event.payload ?? {}) as AppointmentPayload;
    return {
      title: '✔️ Cita completada',
      message: `La ${appointmentLabel(p)} del ${appointmentWhen(p)} fue marcada como atendida.`,
      type: NotificationType.GENERAL,
      originApp: appointmentOrigin(event),
    };
  },

  APPOINTMENT_REMINDER: (event) => {
    const p = (event.payload ?? {}) as AppointmentPayload;
    return {
      title: '⏰ Recordatorio de cita',
      message: `Tienes ${appointmentLabel(p)} el ${appointmentWhen(p)}.`,
      type: NotificationType.GENERAL,
      originApp: appointmentOrigin(event),
    };
  },
};
