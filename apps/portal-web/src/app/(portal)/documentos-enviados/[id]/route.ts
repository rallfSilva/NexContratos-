import { apiStream } from '@/lib/api';

export const dynamic = 'force-dynamic';

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

/** Repassa o arquivo que a própria empresa enviou, sem expor o token ao navegador. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return text('Documento não encontrado.', 404);
  const res = await apiStream(`/v1/portal/sent-documents/${id}/file`);
  if (!res.ok || !res.body) {
    if (res.status === 404 || res.status === 403) return text('Documento não encontrado.', 404);
    let detail = 'Não foi possível baixar o documento.';
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // mantém a mensagem padrão
    }
    return text(detail, res.status === 409 ? 409 : 502);
  }
  const headers = new Headers({ 'cache-control': 'private, no-store' });
  for (const h of ['content-type', 'content-length', 'content-disposition']) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set('x-content-type-options', 'nosniff');
  return new Response(res.body, { status: 200, headers });
}
