import { isUuid, proxyFile } from '@/lib/proxy-file';

export const dynamic = 'force-dynamic';

/** Anexo enviado pela contratada no portal. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; attachmentId: string }> },
) {
  const { id, attachmentId } = await params;
  if (!isUuid(id) || !isUuid(attachmentId)) {
    return new Response('Arquivo não encontrado.', { status: 404 });
  }
  return proxyFile(`/v1/communications/${id}/portal-attachments/${attachmentId}/file`);
}
