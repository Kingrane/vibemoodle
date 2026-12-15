/**
 * Логины, которым показываем бесконечную загрузку вместо приложения.
 * Проверка на клиенте — это вежливая заглушка, а не защита: данные всё равно
 * приходят с Moodle по токену самого пользователя.
 */
const BLOCKED_LOGINS = ["makudi"];

export function isBlocked(login: string | null | undefined): boolean {
  return BLOCKED_LOGINS.includes((login ?? "").trim().toLowerCase());
}
