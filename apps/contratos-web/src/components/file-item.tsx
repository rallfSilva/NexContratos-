import { DetailItem } from '@/components/detail-item';

/** Arquivo de um registro do financeiro, baixado pela rota que confere o acesso na API. */
export function FileItem({ fileId, label }: { fileId: string; label: string }) {
  return (
    <DetailItem
      label={label}
      value={
        <a
          href={`/financeiro/arquivos/${fileId}`}
          className="text-primary hover:underline"
          download
        >
          Baixar arquivo
        </a>
      }
    />
  );
}
