variable "project_id" {
  description = "ID del proyecto de GCP."
  type        = string
  default     = "project-ea0d4de8-cedf-4542-8fa"
}

variable "ack_deadline_seconds" {
  description = "Tiempo de confirmación de las suscripciones (igual que las existentes)."
  type        = number
  default     = 10
}

# Temas nuevos => suscripción que los consume.
variable "new_topics" {
  description = "Temas nuevos que Terraform crea, con su suscripción de notificaciones."
  type        = map(string)
  default = {
    "medical-pet-allergies"        = "sub-notificaciones-allergies"
    "medical-pet-clinical-profile" = "sub-notificaciones-clinical-profile"
    "medical-pet-dewormings"       = "sub-notificaciones-dewormings"
    "veterinary-appointments"      = "sub-notificaciones-veterinary-appointments"
  }
}

# Tema que ya existe (lo publica Calendar). Solo se administra su suscripción.
variable "calendar_topic" {
  description = "Tema existente de Calendar."
  type        = string
  default     = "calendar-event"
}

variable "calendar_subscription" {
  description = "Suscripción de notificaciones sobre calendar-event (ya creada a mano; se importa)."
  type        = string
  default     = "sub-notificaciones-calendar"
}

# Cuenta de servicio del microservicio de notificaciones (necesita leer las suscripciones).
variable "notifications_service_account" {
  description = "Email de la cuenta de servicio de notificaciones (Cloud Run notification-microservice). Vacío = no crear el permiso."
  type        = string
  default     = "20369076707-compute@developer.gserviceaccount.com"
}

# Quién puede publicar en cada tema nuevo. Ej: { "medical-pet-allergies" = "serviceAccount:..." }
variable "publishers" {
  description = "Mapa tema => miembro IAM con rol publisher (formato serviceAccount:email)."
  type        = map(string)
  default     = {}
}
