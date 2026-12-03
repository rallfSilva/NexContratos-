import { apiStream } from '@/lib/api';

/**
 * Download (ou visualização) de uma evidência da fiscalização. Repassa o fluxo da API (que confere a
 * permissão e o órgão) sem expor o token ao navegador.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id))
    return new Response('Evidência não encontrada.', { status: 404 });
  const res = await apiStream(`/v1/inspection-evidences/${id}/file`);
  if (!res.ok || !res.body) {
    const message =
      res.status === 403
        ? 'Você não tem permissão para baixar esta evidência.'
        : res.status === 404
          ? 'Evidência não encontrada.'
          : res.status === 409
            ? 'O arquivo ainda está em verificação antivírus ou foi barrado.'
            : 'Não foi possível baixar a evidência.';
    return new Response(message, {
      status: [403, 404, 409].includes(res.status) ? res.status : 502,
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
