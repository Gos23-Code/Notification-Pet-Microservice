output "new_topics" {
  description = "Temas nuevos creados."
  value       = [for t in google_pubsub_topic.new : t.name]
}

output "new_subscriptions" {
  description = "Suscripciones nuevas creadas (tema => suscripción)."
  value       = { for k, s in google_pubsub_subscription.new : k => s.name }
}

output "calendar_subscription" {
  description = "Suscripción de calendario administrada por Terraform."
  value       = google_pubsub_subscription.calendar.name
}
