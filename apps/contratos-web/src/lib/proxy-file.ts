import 'server-only';
import { apiStream } from './api';

/**
 * Repassa um arquivo da API (download de relatório, entrega ou planilha) sem expor o token, com
 * mensagem curta quando a API recusa.
 */
export async function proxyFile(path: string, init?: RequestInit): Promise<Response> {
  const res = await apiStream(path, init);
  if (!res.ok || !res.body) {
    let detail = '';
    try {
      const body = (await res.json()) as { detail?: string; title?: string };
      detail = body.detail ?? body.title ?? '';
    } catch {
      detail = '';
    }
    const message =
      res.status === 403
        ? 'Você não tem permissão para baixar este arquivo.'
        : res.status === 404
          ? 'Arquivo não encontrado.'
          : detail || 'Não foi possível gerar ou baixar o arquivo.';
    return new Response(message, {
      status: [403, 404, 409, 422].includes(res.status) ? res.status : 502,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const headers = new Headers({ 'cache-control': 'private, no-store' });
  for (const h of ['content-type', 'content-length', 'content-disposition']) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set('x-content-type-options', 'nosniff');
  return new Response(res.body, { status: 200, headers });
}

export const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);
