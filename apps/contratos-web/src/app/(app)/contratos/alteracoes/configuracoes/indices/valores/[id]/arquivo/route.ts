import { apiStream } from '@/lib/api';

/**
 * Download do arquivo da fonte de um valor de índice de reajuste. Repassa o fluxo da API (que confere a
 * permissão e o órgão) sem expor o token ao navegador.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('Arquivo não encontrado.', { status: 404 });
  const res = await apiStream(`/v1/adjustment-index-values/${id}/file`);
  if (!res.ok || !res.body) {
    const message =
      res.status === 403
        ? 'Você não tem permissão para baixar este arquivo.'
        : res.status === 404
          ? 'Arquivo não encontrado.'
          : 'Não foi possível baixar o arquivo.';
    return new Response(message, {
      status: res.status === 403 || res.status === 404 ? res.status : 502,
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
