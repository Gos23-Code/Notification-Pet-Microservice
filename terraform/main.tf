# ---------------------------------------------------------------
# Temas nuevos (Medical y Calendar, citas veterinarias)
# ---------------------------------------------------------------
resource "google_pubsub_topic" "new" {
  for_each = var.new_topics
  name     = each.key
}

# Suscripción pull de notificaciones para cada tema nuevo
resource "google_pubsub_subscription" "new" {
  for_each             = var.new_topics
  name                 = each.value
  topic                = google_pubsub_topic.new[each.key].id
  ack_deadline_seconds = var.ack_deadline_seconds
}

# ---------------------------------------------------------------
# Suscripción de calendario: el tema calendar-event ya existe y lo
# publica Calendar. Aquí solo se administra la suscripción de notificaciones.
# La suscripción ya fue creada a mano; ver imports.tf.
# ---------------------------------------------------------------
resource "google_pubsub_subscription" "calendar" {
  name                 = var.calendar_subscription
  topic                = "projects/${var.project_id}/topics/${var.calendar_topic}"
  ack_deadline_seconds = var.ack_deadline_seconds
}

# ---------------------------------------------------------------
# Permisos IAM
# ---------------------------------------------------------------

# Notificaciones debe poder leer todas sus suscripciones
locals {
  notification_subscriptions = merge(
    { for k, s in google_pubsub_subscription.new : k => s.name },
    { calendar = google_pubsub_subscription.calendar.name }
  )
}

resource "google_pubsub_subscription_iam_member" "notifications_subscriber" {
  for_each     = var.notifications_service_account == "" ? {} : local.notification_subscriptions
  subscription = each.value
  role         = "roles/pubsub.subscriber"
  member       = "serviceAccount:${var.notifications_service_account}"
}

# Quién publica en cada tema nuevo
resource "google_pubsub_topic_iam_member" "publisher" {
  for_each = var.publishers
  topic    = google_pubsub_topic.new[each.key].name
  role     = "roles/pubsub.publisher"
  member   = each.value
}
