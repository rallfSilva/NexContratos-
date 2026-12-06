import { isUuid, proxyFile } from '@/lib/proxy-file';

/** PDF de um relatório da central (só quem pediu baixa). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return new Response('Relatório não encontrado.', { status: 404 });
  return proxyFile(`/v1/reports/issuances/${id}/file`);
}
