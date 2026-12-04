import { apiStream } from '@/lib/api';

/**
 * Download do arquivo de nota, liquidação, pagamento ou glosa. Repassa o fluxo da API (que confere
 * a permissão, o órgão e o contrato do registro) sem expor o token ao navegador.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('Arquivo não encontrado.', { status: 404 });
  const res = await apiStream(`/v1/finance/files/${id}`);
  if (!res.ok || !res.body) {
    const message =
      res.status === 403
        ? 'Você não tem permissão para baixar este arquivo.'
        : res.status === 404
          ? 'Arquivo não encontrado.'
          : res.status === 409
            ? 'O arquivo ainda está em verificação antivírus ou foi barrado por ele.'
            : 'Não foi possível baixar o arquivo.';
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
