import { proxyFile } from '@/lib/proxy-file';

/** Planilha do construtor: repassa a definição (só chaves e valores) para a API montar. */
export async function POST(req: Request) {
  const form = await req.formData();
  const definition = form.get('definition');
  const format = form.get('format') === 'csv' ? 'csv' : 'xlsx';
  const title = form.get('title');
  if (typeof definition !== 'string' || definition.length > 20_000) {
    return new Response('Definição inválida.', { status: 422 });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(definition);
  } catch {
    return new Response('Definição inválida.', { status: 422 });
  }
  return proxyFile('/v1/report-builder/export', {
    method: 'POST',
    body: JSON.stringify({
      definition: parsed,
      format,
      ...(typeof title === 'string' && title.trim().length >= 3 ? { title: title.trim() } : {}),
    }),
  });
}
