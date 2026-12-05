import { PR_IMPORT_COLUMNS, type PriceRegistrationDetail } from '@nexmind/contracts';
import { Card, CardHeader, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { ImportForm } from './import-form';

export const metadata = { title: 'Importar itens da ata · NexContratos' };

export default async function ImportItemsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await load(() =>
    api<PriceRegistrationDetail>(`/v1/price-registrations/${encodeURIComponent(id)}`),
  );
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const pr = result.data;
  if (!pr.permissions.manageItems || pr.status !== 'rascunho') return <Denied />;
  return (
    <>
      <PageHeader
        title={`Importar itens da ata ${pr.number}`}
        description="Planilha CSV (separada por ponto e vírgula ou vírgula) ou XLSX. Primeiro a prévia; a gravação é tudo ou nada."
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <ImportForm registrationId={pr.id} />
        </Card>
        <Card>
          <CardHeader title="Colunas esperadas" description="Na primeira linha, nesta grafia." />
          <ul className="space-y-1 p-5 font-mono text-sm text-fg">
            {PR_IMPORT_COLUMNS.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p className="border-t border-line p-5 text-sm text-fg-muted">
            Obrigatórias: numero, descricao, unidade, cnpj_fornecedor, quantidade e preco_unitario.
            O fornecedor precisa estar no cadastro de fornecedores; entra na ata como titular.
          </p>
        </Card>
      </div>
      <p className="mt-4 text-sm">
        <Link href={`/atas/${pr.id}?aba=itens`} className="text-primary hover:underline">
          Voltar aos itens da ata
        </Link>
      </p>
    </>
  );
}
