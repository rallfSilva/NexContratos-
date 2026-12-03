import { apiStream } from '@/lib/api';

/** Imagem do brasão do órgão, repassada da API (qualquer pessoa do órgão pode ver). */
export async function GET() {
  const res = await apiStream('/v1/organization/coat-of-arms');
  if (!res.ok || !res.body) {
    return new Response(null, { status: res.status === 404 ? 404 : 502 });
  }
  const type = res.headers.get('content-type') ?? '';
  if (type !== 'image/png' && type !== 'image/jpeg') return new Response(null, { status: 502 });
  return new Response(res.body, {
    status: 200,
    headers: {
      'content-type': type,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
