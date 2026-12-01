/**
 * App que originó la notificación (columna `origin_app`).
 * - MyAnimaLog: app de los dueños.
 * - MyAnimaLogVet: app de las clínicas.
 * Los valores coinciden con la restricción notifications_origin_app_check de Supabase.
 */
export enum OriginApp {
  MY_ANIMALOG = 'MyAnimaLog',
  MY_ANIMALVET = 'MyAnimaLogVet',
}
