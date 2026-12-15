/**
 * Пароль на «секретную кнопку» (промпт для агента). Пусто — кнопка открыта
 * всем, как раньше; задан — сначала спрашиваем пароль, как у «супер кнопки 2».
 */
export const SECRET_PASSWORD = import.meta.env.VITE_SECRET_PASSWORD ?? "";
export const SECRET_LOCKED = SECRET_PASSWORD.length > 0;
