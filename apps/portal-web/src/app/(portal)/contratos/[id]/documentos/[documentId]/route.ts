import { apiStream } from '@/lib/api';

export const dynamic = 'force-dynamic';

const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

/** Repassa o arquivo disponibilizado sem expor o token ao navegador. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; documentId: string }> },
) {
  const { id, documentId } = await params;
  if (!isUuid(id) || !isUuid(documentId)) return notFound();
  const res = await apiStream(`/v1/portal/contracts/${id}/documents/${documentId}/file`);
  if (!res.ok || !res.body) {
    if (res.status === 404 || res.status === 403) return notFound();
    let detail = 'Não foi possível baixar o arquivo.';
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // mantém a mensagem padrão
    }
    return new Response(detail, {
      status: res.status === 409 ? 409 : 502,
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

const notFound = () =>
  new Response('Documento não encontrado.', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
