import 'server-only';
import type { FinanceFilePurpose, FinanceFileUpload } from '@nexmind/contracts';
import { api } from '@/lib/api';

/**
 * Envia o arquivo do formulário (campo `arquivo`) antes de gravar a nota, a liquidação ou o
 * pagamento. Sem arquivo escolhido, devolve null e o registro segue sem anexo. Um erro da API
 * (formato, tamanho, permissão) sobe como ApiError e aparece no campo `arquivo` do formulário.
 */
export async function uploadFinanceFile(
  fd: FormData,
  contractId: string,
  purpose: FinanceFilePurpose,
): Promise<string | null> {
  const file = fd.get('arquivo');
  if (!(file instanceof File) || file.size === 0) return null;
  const multipart = new FormData();
  multipart.set('dados', JSON.stringify({ purpose }));
  multipart.set('arquivo', file, file.name);
  const r = await api<FinanceFileUpload>(
    `/v1/contracts/${encodeURIComponent(contractId)}/finance/files`,
    { method: 'POST', body: multipart },
  );
  return r.fileId;
}
