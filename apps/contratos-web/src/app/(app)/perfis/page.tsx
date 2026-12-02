import type { AccessHistoryItem, Page, RoleSummary } from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, PageHeader, Table, Td, Th } from '@nexmind/ui';
import { Pagination } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { listHref } from '@/lib/form-data';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { HistoryList } from './history-list';

export const metadata = { title: 'Perfis e permissões · NexContratos' };

const HISTORY_PAGE = 15;

export default async function RolesPage({
  searchParams,
}: {
  searchParams: Promise<{ arquivados?: string; pagina?: string }>;
}) {
  const { arquivados = '', pagina = '1' } = await searchParams;
  const page = Math.max(1, Number.parseInt(pagina, 10) || 1);
  const withArchived = arquivados === 'sim';
  const [me, result, history] = await Promise.all([
    getMe(),
    load(() =>
      api<{ items: RoleSummary[] }>(`/v1/roles?includeArchived=${withArchived ? 'true' : 'false'}`),
    ),
    load(() =>
      api<Page<AccessHistoryItem>>(`/v1/roles/history?page=${page}&pageSize=${HISTORY_PAGE}`),
    ),
  ]);

  return (
    <>
      <PageHeader
        title="Perfis e permissões"
        description="Cada perfil reúne permissões. O alcance (órgão inteiro, entidade ou unidade) é definido ao atribuir o perfil ao servidor."
        action={
          can(me, 'core:role:manage') ? (
            <Link href="/perfis/novo" className={buttonClass('primary')}>
              Novo perfil
            </Link>
          ) : null
        }
      />
      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          <CardHeader
            title="Perfis do órgão"
            action={
              <Link
                href={withArchived ? '/perfis' : '/perfis?arquivados=sim'}
                className="text-sm text-fg-muted underline-offset-2 hover:underline"
              >
                {withArchived ? 'Ocultar arquivados' : 'Mostrar arquivados'}
              </Link>
            }
          />
          <div className="overflow-x-auto">
            <Table>
              <caption className="sr-only">Perfis do órgão</caption>
              <thead>
                <tr>
                  <Th>Perfil</Th>
                  <Th className="text-right">Permissões</Th>
                  <Th className="text-right">Servidores</Th>
                  <Th>Tipo</Th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((r) => (
                  <tr key={r.id}>
                    <Td>
                      <Link
                        href={`/perfis/${r.id}`}
                        className="font-medium text-heading underline-offset-2 hover:underline"
                      >
                        {r.name}
                      </Link>
                      {r.description ? (
                        <p className="text-xs text-fg-muted">{r.description}</p>
                      ) : null}
                    </Td>
                    <Td className="text-right tabular-nums">{r.permissionCount}</Td>
                    <Td className="text-right tabular-nums">{r.memberCount}</Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        <Badge tone={r.isSystem ? 'info' : 'neutral'}>
                          {r.isSystem ? 'Padrão do sistema' : 'Do órgão'}
                        </Badge>
                        {r.archived ? <Badge tone="warn">Arquivado</Badge> : null}
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </Card>
      )}

      <Card className="mt-6">
        <CardHeader
          title="Histórico de alterações de acesso"
          description="Criação e alteração de perfis, convites, atribuições e retiradas, com o motivo informado."
        />
        {history.error ? (
          <div className="p-5">
            <Problem error={history.error} />
          </div>
        ) : (
          <>
            <HistoryList items={history.data.items} />
            <div className="border-t border-line p-4">
              <Pagination
                page={page}
                pageCount={Math.ceil(history.data.total / HISTORY_PAGE)}
                hrefFor={(p) => listHref('/perfis', { arquivados }, { pagina: String(p) })}
              />
            </div>
          </>
        )}
      </Card>
    </>
  );
}
