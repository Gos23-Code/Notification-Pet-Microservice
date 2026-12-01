terraform {
  required_version = ">= 1.6"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }

  # Estado local por ahora. Cuando exista un bucket para el estado, cambia a:
  #
  # backend "gcs" {
  #   bucket = "NOMBRE-DEL-BUCKET-DE-STATE"
  #   prefix = "pubsub"
  # }
}

provider "google" {
  project = var.project_id
}
