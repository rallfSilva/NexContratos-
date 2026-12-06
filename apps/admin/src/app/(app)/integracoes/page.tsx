import { Badge, Button, Card, CardHeader, EmptyState, inputClass, PageHeader } from '@nexmind/ui';
import { api } from '@/lib/api';
import { getPlatformUser } from '@/lib/platform';
import { enableProduction, revokeProduction } from './actions';

export const metadata = { title: 'Integração PNCP · Painel NexMind' };

interface PncpTenant {
  tenantId: string;
  tenantName: string;
  environment: string;
  status: string;
  active: boolean;
  productionEnabledAt: string | null;
  productionEnabledBy: string | null;
  lastCheckAt: string | null;
  lastCheckStatus: string | null;
  lastSuccessAt: string | null;
  consecutiveFailures: number;
  treinamentoConfirmedAt: string | null;
}

const FLASH: Record<string, string> = {
  liberada: 'Produção liberada para o cliente.',
  revogada: 'Liberação de produção retirada. O cliente voltou para treinamento.',
};

const when = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('pt-BR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'America/Sao_Paulo',
      }).format(new Date(iso))
    : '—';

/**
 * Conector PNCP de cada cliente. A NexMind libera produção só depois de um teste completo em
 * treinamento, registrando a evidência; o cliente não consegue liberar sozinho.
 */
export default async function PncpIntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; erro?: string }>;
}) {
  const [sp, user, { items }] = await Promise.all([
    searchParams,
    getPlatformUser(),
    api<{ items: PncpTenant[] }>('/v1/platform/integrations/pncp'),
  ]);
  const release = user.role === 'platform_superadmin' || user.role === 'platform_support';
  return (
    <>
      <PageHeader
        title="Integração PNCP"
        description="Situação do conector de cada cliente e liberação do ambiente de produção."
      />
      {sp.ok && FLASH[sp.ok] ? (
        <p role="status" className="mb-4 rounded border border-line bg-surface p-3 text-sm">
          {FLASH[sp.ok]}
        </p>
      ) : null}
      {sp.erro ? (
        <p
          role="alert"
          className="mb-4 rounded border border-line bg-surface p-3 text-sm text-critical-fg"
        >
          {sp.erro}
        </p>
      ) : null}
      <Card>
        <CardHeader title="Clientes com o conector configurado" />
        {items.length === 0 ? (
          <EmptyState title="Nenhum cliente configurou a integração" />
        ) : (
          <ul className="divide-y divide-line">
            {items.map((t) => (
              <li key={t.tenantId} className="space-y-3 p-5" data-testid="pncp-tenant">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{t.tenantName}</p>
                  <div className="flex gap-2">
                    <Badge tone={t.productionEnabledAt ? 'ok' : 'neutral'}>
                      {t.productionEnabledAt ? 'Produção liberada' : 'Somente treinamento'}
                    </Badge>
                    <Badge tone={t.active ? 'info' : 'neutral'}>{t.status}</Badge>
                  </div>
                </div>
                <dl className="grid gap-3 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-xs text-fg-muted">Ambiente em uso</dt>
                    <dd>{t.environment}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-fg-muted">Último teste</dt>
                    <dd>
                      {when(t.lastCheckAt)} {t.lastCheckStatus ? `· ${t.lastCheckStatus}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-fg-muted">Teste completo em treinamento</dt>
                    <dd>{when(t.treinamentoConfirmedAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-fg-muted">Falhas seguidas</dt>
                    <dd className="tabular-nums">{t.consecutiveFailures}</dd>
                  </div>
                </dl>
                {t.productionEnabledAt ? (
                  <p className="text-xs text-fg-muted">
                    Liberada em {when(t.productionEnabledAt)} por {t.productionEnabledBy ?? '—'}
                  </p>
                ) : null}
                {release && !t.productionEnabledAt && t.treinamentoConfirmedAt ? (
                  <form action={enableProduction} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="tenantId" value={t.tenantId} />
                    <label className="min-w-72 flex-1 text-sm">
                      Evidência dos testes em treinamento
                      <input
                        name="evidence"
                        required
                        minLength={20}
                        maxLength={2000}
                        className={inputClass}
                        placeholder="Ex.: publicação, retificação e exclusão de contrato e termo testadas em 06/12"
                      />
                    </label>
                    <Button type="submit">Liberar produção</Button>
                  </form>
                ) : null}
                {release && t.productionEnabledAt ? (
                  <form action={revokeProduction} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="tenantId" value={t.tenantId} />
                    <label className="min-w-72 flex-1 text-sm">
                      Motivo para retirar a liberação
                      <input
                        name="reason"
                        required
                        minLength={10}
                        maxLength={500}
                        className={inputClass}
                      />
                    </label>
                    <Button type="submit" variant="secondary">
                      Retirar liberação
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
