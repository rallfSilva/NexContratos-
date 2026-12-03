import { apiStream } from '@/lib/api';

const ALLOWED = ['kind', 'contractId', 'organizationId', 'year', 'periodStart', 'periodEnd'];

/** Planilha XLSX gerada na hora pela API, com os filtros escolhidos na tela. */
export async function GET(req: Request) {
  const from = new URL(req.url).searchParams;
  const qs = new URLSearchParams();
  for (const k of ALLOWED) {
    const v = from.get(k);
    if (v) qs.set(k, v);
  }
  const res = await apiStream(`/v1/finance/reports-xlsx?${qs}`);
  if (!res.ok || !res.body) {
    const message =
      res.status === 403
        ? 'Você não tem permissão para emitir relatórios financeiros.'
        : res.status === 400 || res.status === 422
          ? 'Revise os filtros: o resumo do contrato exige escolher o contrato.'
          : 'Não foi possível gerar a planilha.';
    return new Response(message, {
      status: [400, 403, 422].includes(res.status) ? res.status : 502,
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
