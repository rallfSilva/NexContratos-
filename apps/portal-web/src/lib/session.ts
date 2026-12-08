import 'server-only';
import { apiStream } from './api';

/** Registra no log de acesso a entrada no portal ou a troca de órgão (resposta 204). */
export async function recordSession(event: 'login' | 'tenant_selected'): Promise<number> {
  const res = await apiStream('/v1/portal/session', {
    method: 'POST',
    body: JSON.stringify({ event }),
  });
  return res.status;
}
