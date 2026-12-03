import { apiStream } from '@/lib/api';

/**
 * Exportação CSV da listagem com os filtros da URL. Repassa o fluxo da API, que confere a
 * permissão `contracts:contract:export`, aplica o alcance do perfil e registra a auditoria.
 */
export async function GET(req: Request) {
  const qs = new URL(req.url).searchParams;
  qs.delete('pagina');
  const res = await apiStream(`/v1/contracts/export${qs.size ? `?${qs}` : ''}`);
  if (!res.ok || !res.body) {
    const message =
      res.status === 403
        ? 'Você não tem permissão para exportar contratos.'
        : res.status === 400 || res.status === 422
          ? 'Revise os filtros: algum valor está em formato inválido.'
          : 'Não foi possível exportar.';
    return new Response(message, {
      status: [400, 403, 422].includes(res.status) ? res.status : 502,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const headers = new Headers({ 'cache-control': 'private, no-store' });
  for (const h of ['content-type', 'content-disposition']) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(res.body, { status: 200, headers });
}
