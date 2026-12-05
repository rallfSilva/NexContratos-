import type { AdjustmentIndex, IndexValue } from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatPct } from '@/lib/changes-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { addIndexValue, toggleIndex } from '../../actions';
import { IndexValueDialog } from '../../config-dialogs';

export const metadata = { title: 'Índice de reajuste · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Índice criado. Lance os valores mensais com a fonte.',
  valor: 'Valor lançado.',
  corrigido: 'Valor corrigido. O anterior continua no histórico.',
  situacao: 'Situação do índice atualizada.',
};

const month = (iso: string) => iso.slice(0, 7).split('-').reverse().join('/');

export default async function IndexPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; todos?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() =>
      api<{ index: AdjustmentIndex; items: IndexValue[] }>(
        `/v1/adjustment-indices/${encodeURIComponent(id)}/values`,
      ),
    ),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const { index: i, items } = result.data;
  const superseded = new Set(items.map((v) => v.supersedesId).filter(Boolean));
  const canValues =
    can(me, 'contracts:price_adjustment:manage') || can(me, 'contracts:change:configure');
  const configure = can(me, 'contracts:change:configure');
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Alterações contratuais', href: '/contratos/alteracoes' },
          { label: 'Configurações', href: '/contratos/alteracoes/configuracoes?aba=indices' },
          { label: i.name },
        ]}
      />
      <PageHeader
        title={i.name}
        description={`${i.source}${i.sgsSeries ? ` · série SGS ${i.sgsSeries}` : ''}${i.description ? ` · ${i.description}` : ''}`}
        action={
          <div className="flex flex-wrap gap-2">
            {canValues && i.active ? (
              <IndexValueDialog action={addIndexValue} indexId={i.id} />
            ) : null}
            {configure ? (
              <ReasonAction
                action={toggleIndex}
                fields={{ id: i.id, active: String(!i.active) }}
                label={i.active ? 'Desativar' : 'Reativar'}
                title={i.active ? 'Desativar o índice' : 'Reativar o índice'}
                description={
                  i.active
                    ? 'O índice deixa de aparecer nos novos cálculos. Os cálculos gravados continuam valendo.'
                    : 'O índice volta a aparecer nos cálculos.'
                }
                confirmLabel="Confirmar"
                needsReason={false}
              />
            ) : null}
          </div>
        }
      />
      <Flash message={sp.ok ? (OK[sp.ok] ?? null) : null} />
      <div className="mb-4 flex gap-2">
        <Badge tone={i.active ? 'ok' : 'neutral'}>{i.active ? 'Ativo' : 'Inativo'}</Badge>
        {i.sourceUrl ? (
          <a
            href={i.sourceUrl}
            className="text-sm text-primary hover:underline"
            rel="noreferrer noopener"
            target="_blank"
          >
            Fonte oficial
          </a>
        ) : null}
      </div>
      <Card>
        <CardHeader
          title="Valores mensais"
          description="Os valores substituídos ficam riscados, com o motivo da correção no valor novo."
        />
        {items.length === 0 ? (
          <EmptyState title="Nenhum valor lançado" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Mês</Th>
                <Th className="text-right">Variação</Th>
                <Th className="text-right">Número-índice</Th>
                <Th>Fonte</Th>
                <Th>Registro</Th>
                <Th>
                  <span className="sr-only">Ações</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {items.map((v) => {
                const old = superseded.has(v.id);
                return (
                  <tr key={v.id} className={old ? 'text-fg-muted line-through' : undefined}>
                    <Td>{month(v.referenceMonth)}</Td>
                    <Td className="text-right tabular-nums">
                      {v.monthlyRate ? formatPct(v.monthlyRate) : '—'}
                    </Td>
                    <Td className="text-right tabular-nums">{v.indexNumber ?? '—'}</Td>
                    <Td className="text-xs">
                      {v.sourceReference}
                      {v.fileId ? (
                        <a
                          href={`/contratos/alteracoes/configuracoes/indices/valores/${v.id}/arquivo`}
                          className="block text-primary hover:underline"
                        >
                          Baixar o arquivo da fonte
                        </a>
                      ) : null}
                      {v.reason ? (
                        <span className="block no-underline">Correção: {v.reason}</span>
                      ) : null}
                    </Td>
                    <Td className="text-xs">
                      {v.origin === 'sgs' ? 'SGS · ' : ''}
                      {formatDateTime(v.createdAt)} · {v.createdBy ?? 'sistema'}
                    </Td>
                    <Td>
                      {canValues && !old ? (
                        <IndexValueDialog
                          action={addIndexValue}
                          indexId={i.id}
                          correcting={{ id: v.id, month: v.referenceMonth }}
                        />
                      ) : null}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
