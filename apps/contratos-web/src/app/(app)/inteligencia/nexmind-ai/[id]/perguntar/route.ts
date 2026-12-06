import { apiStream } from '@/lib/api';

/**
 * Pergunta ao assistente: repassa o streaming da API (uma linha JSON por evento) sem expor o
 * token. Só aceita chamadas da própria origem.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  if (!origin || !host || new URL(origin).host !== host) {
    return new Response('Origem não permitida.', { status: 403 });
  }
  if (!/^[0-9a-f-]{36}$/i.test(id))
    return new Response('Conversa não encontrada.', { status: 404 });
  const body = (await req.json().catch(() => null)) as { question?: unknown } | null;
  const question = typeof body?.question === 'string' ? body.question.slice(0, 2_000) : '';
  const res = await apiStream(`/v1/ai/conversations/${id}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question }),
    signal: req.signal,
  });
  if (!res.ok || !res.body) {
    const problem = (await res.json().catch(() => null)) as { detail?: string } | null;
    return Response.json(
      { detail: problem?.detail ?? 'Não foi possível enviar a pergunta.' },
      { status: res.status >= 400 && res.status < 500 ? res.status : 502 },
    );
  }
  return new Response(res.body, {
    status: 200,
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    },
  });
}
