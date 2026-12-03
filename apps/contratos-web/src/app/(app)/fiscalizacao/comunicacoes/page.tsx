import { COMMUNICATION_STATUS, type CommunicationSummary } from '@nexmind/contracts';
import { buttonClass, Card, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { CommunicationList } from '../record-lists';

export const metadata = { title: 'Comunicações · Fiscalização · NexContratos' };

export default async function CommunicationsPage({
  searchParams,
}: {
  searchParams: Promise<{ situacao?: string; vencidas?: string }>;
}) {
  const p = await searchParams;
  const situacao = p.situacao && p.situacao in COMMUNICATION_STATUS ? p.situacao : '';
  const vencidas = p.vencidas === '1';
  const qs = new URLSearchParams({ limit: '500' });
  if (situacao) qs.set('status', situacao);
  if (vencidas) qs.set('overdue', 'true');
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<{ items: CommunicationSummary[] }>(`/v1/communications?${qs}`)),
  ]);
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Fiscalização', href: '/fiscalizacao' }, { label: 'Comunicações' }]}
      />
      <PageHeader
        title="Comunicações com a contratada"
        description="Solicitações, notificações e pedidos de manifestação, com aprovação do gestor, envio e prazo de resposta."
        action={
          can(me, 'contracts:communication:draft') ? (
            <Link href="/fiscalizacao/comunicacoes/nova" className={buttonClass('primary')}>
              Nova comunicação
            </Link>
          ) : null
        }
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(COMMUNICATION_STATUS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="vencidas" value="1" defaultChecked={vencidas} />
          Só com prazo vencido
        </label>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>
      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          <CommunicationList items={result.data.items} empty="Nenhuma comunicação encontrada" />
        </Card>
      )}
    </>
  );
}
