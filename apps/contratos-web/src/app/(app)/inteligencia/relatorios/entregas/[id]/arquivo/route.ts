import { isUuid, proxyFile } from '@/lib/proxy-file';

/** Arquivo de uma entrega agendada (só o destinatário baixa). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return new Response('Entrega não encontrada.', { status: 404 });
  return proxyFile(`/v1/report-deliveries/${id}/file`);
}
