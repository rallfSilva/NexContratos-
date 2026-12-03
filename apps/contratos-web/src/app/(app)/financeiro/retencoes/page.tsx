import { WITHHOLDING_TAXES, type WithholdingType } from '@nexmind/contracts';
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { createWithholdingType, toggleWithholdingType } from './actions';
import { WithholdingTypeDialog } from './type-dialog';

export const metadata = { title: 'Tipos de retenção · Financeiro · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Tipo de retenção cadastrado.',
  ativado: 'Tipo de retenção reativado.',
  desativado: 'Tipo de retenção desativado. Retenções já registradas não mudam.',
};

export default async function WithholdingTypesPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string }>;
}) {
  const { ok } = await searchParams;
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<{ items: WithholdingType[] }>('/v1/finance/withholding-types')),
  ]);
  const manage = can(me, 'contracts:withholding_type:manage');
  return (
    <>
      <Breadcrumb items={[{ label: 'Financeiro' }, { label: 'Tipos de retenção' }]} />
      <PageHeader
        title="Tipos de retenção"
        description="Tributos retidos na fonte ao liquidar (IRRF, contribuições federais, INSS, ISS, IBS e CBS)."
        action={manage ? <WithholdingTypeDialog action={createWithholdingType} /> : null}
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />
      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState title="Nenhum tipo de retenção" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Nome</Th>
                  <Th>Tributo</Th>
                  <Th>Situação</Th>
                  {manage ? <Th>Ações</Th> : null}
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((t) => (
                  <tr key={t.id}>
                    <Td>
                      {t.name}
                      <span className="block text-xs text-fg-muted">
                        {t.code}
                        {t.isSystem ? ' · padrão do sistema' : ''}
                      </span>
                    </Td>
                    <Td>{WITHHOLDING_TAXES[t.tax]}</Td>
                    <Td>
                      <Badge tone={t.active ? 'ok' : 'neutral'}>
                        {t.active ? 'Ativo' : 'Inativo'}
                      </Badge>
                    </Td>
                    {manage ? (
                      <Td>
                        <ReasonAction
                          action={toggleWithholdingType}
                          fields={{ id: t.id, active: t.active ? 'false' : 'true' }}
                          label={t.active ? `Desativar ${t.name}` : `Reativar ${t.name}`}
                          variant="ghost"
                          title={
                            t.active
                              ? 'Desativar o tipo de retenção'
                              : 'Reativar o tipo de retenção'
                          }
                          description={
                            t.active
                              ? 'Ele deixa de aparecer nas novas liquidações.'
                              : 'Ele volta a aparecer nas novas liquidações.'
                          }
                          confirmLabel="Confirmar"
                          needsReason={false}
                        />
                      </Td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
