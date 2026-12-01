# Suscripción creada a mano antes de Terraform. Este bloque hace que Terraform
# la adopte en el state en vez de intentar crearla (y fallar por duplicado).
# Requiere Terraform >= 1.5. Después del primer apply puedes borrar este archivo.
import {
  to = google_pubsub_subscription.calendar
  id = "projects/project-ea0d4de8-cedf-4542-8fa/subscriptions/sub-notificaciones-calendar"
}
