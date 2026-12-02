import 'server-only';
import { ApiError } from './api';

/** Executa a consulta e devolve o erro da API como dado, para a tela explicar o que houve. */
export async function load<T>(
  fn: () => Promise<T>,
): Promise<{ data: T; error?: undefined } | { data?: undefined; error: ApiError }> {
  try {
    return { data: await fn() };
  } catch (error) {
    if (error instanceof ApiError) return { error };
    throw error;
  }
}
