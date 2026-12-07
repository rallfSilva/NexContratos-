import { apiStream } from '@/lib/api';

const KINDS = new Set(['clientes', 'assinaturas', 'consumo']);

/** Download das listas em CSV, repassando a resposta da API sem expor o token ao navegador. */
export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!KINDS.has(kind)) return new Response('Exportação não encontrada.', { status: 404 });
  const res = await apiStream(`/v1/platform/exports/${kind}`);
  if (!res.ok || !res.body) {
    return new Response(
      res.status === 403
        ? 'Você não tem permissão para esta exportação.'
        : 'Não foi possível exportar.',
      {
        status: res.status === 403 ? 403 : 502,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      },
    );
  }
  const headers = new Headers({ 'cache-control': 'private, no-store' });
  for (const h of ['content-type', 'content-disposition']) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set('x-content-type-options', 'nosniff');
  return new Response(res.body, { status: 200, headers });
}
