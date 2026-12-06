import {
  PNCP_ENVIRONMENT_LABELS,
  PNCP_OPERATION_KIND_LABELS,
  PNCP_OPERATION_STATUS_LABELS,
  PNCP_RECORD_TYPE_LABELS,
  type PncpOperation,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { OPERATION_TONE } from '@/lib/pncp-ui';

export const metadata = { title: 'Central de publicações no PNCP · NexContratos' };

const VIEWS: Record<string, { label: string; statuses: string }> = {
  abertas: {
    label: 'Em andamento',
    statuses: 'pendencias,pronta,aguardando_autorizacao,autorizada,enviando,falha,incerta',
  },
  autorizar: { label: 'Aguardando autorização', statuses: 'aguardando_autorizacao' },
  atencao: { label: 'Precisam de atenção', statuses: 'pendencias,falha,incerta,rejeitada' },
  concluidas: { label: 'Concluídas', statuses: 'publicada' },
  todas: { label: 'Todas', statuses: '' },
};

/** Central de publicações (fase 11): tudo o que foi preparado, autorizado e enviado ao PNCP. */
export default async function PncpPublicationsPage({
  searchParams,
}: {
  searchParams: Promise<{ ver?: string; tipo?: string }>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:pncp:read') || !me.modules.includes('contracts.pncp')) return <Denied />;
  const view = sp.ver && sp.ver in VIEWS ? sp.ver : 'abertas';
  const qs = new URLSearchParams();
  if (VIEWS[view]!.statuses) qs.set('status', VIEWS[view]!.statuses);
  if (sp.tipo && sp.tipo in PNCP_RECORD_TYPE_LABELS) qs.set('recordType', sp.tipo);
  const ops = await load(() => api<{ items: PncpOperation[] }>(`/v1/pncp/operations?${qs}`));
  return (
    <>
      <PageHeader
        title="Central de publicações no PNCP"
        description="Cada publicação é preparada, conferida e autorizada antes do envio. O envio é feito pela plataforma e o resultado volta para cá."
        action={
          <Link href="/integracoes/pncp" className={buttonClass('secondary')}>
            Configuração
          </Link>
        }
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Mostrar" htmlFor="ver">
          <select id="ver" name="ver" defaultValue={view} className={inputClass}>
            {Object.entries(VIEWS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tipo" htmlFor="tipo">
          <select id="tipo" name="tipo" defaultValue={sp.tipo ?? ''} className={inputClass}>
            <option value="">Todos</option>
            {Object.entries(PNCP_RECORD_TYPE_LABELS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>
      {ops.error ? (
        <Problem error={ops.error} />
      ) : (
        <Card>
          {ops.data.items.length === 0 ? (
            <EmptyState
              title="Nenhuma publicação"
              description="Prepare a publicação pela aba PNCP do contrato."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table data-testid="pncp-operations">
                <thead>
                  <tr>
                    <Th>Registro</Th>
                    <Th>Operação</Th>
                    <Th>Preparada</Th>
                    <Th>Situação</Th>
                  </tr>
                </thead>
                <tbody>
                  {ops.data.items.map((o) => (
                    <tr key={o.id}>
                      <Td className="max-w-md">
                        <Link
                          href={`/integracoes/pncp/publicacoes/${o.id}`}
                          className="font-medium text-primary hover:underline"
                        >
                          {o.label}
                        </Link>
                        {o.controlNumber ? (
                          <p className="text-xs text-fg-muted">{o.controlNumber}</p>
                        ) : null}
                      </Td>
                      <Td>
                        {PNCP_OPERATION_KIND_LABELS[o.kind]}
                        <p className="text-xs text-fg-muted">
                          {PNCP_ENVIRONMENT_LABELS[o.environment]}
                        </p>
                      </Td>
                      <Td>
                        {formatDateTime(o.preparedAt)}
                        <p className="text-xs text-fg-muted">{o.preparedByName}</p>
                      </Td>
                      <Td>
                        <Badge tone={OPERATION_TONE[o.status]}>
                          {PNCP_OPERATION_STATUS_LABELS[o.status]}
                        </Badge>
                        {o.status === 'pendencias' ? (
                          <p className="text-xs text-fg-muted">
                            {o.issues.filter((i) => i.blocking).length} pendência(s)
                          </p>
                        ) : null}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
