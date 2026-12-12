import {
  PORTAL_PROFILE_LABELS,
  PORTAL_SHARE_RESOURCE_LABELS,
  type PortalCommunication,
  type PortalHome,
  type PortalPending,
} from '@nexmind/contracts';
import { Badge, Card, EmptyState, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { api } from '@/lib/api';
import { contractStatus, formatDate, formatDateTime } from '@/lib/format';

export const metadata = { title: 'Início · Portal do Contratado' };

export default async function HomePage() {
  const [home, { items: communications }, work] = await Promise.all([
    api<PortalHome>('/v1/portal/home'),
    api<{ items: PortalCommunication[] }>('/v1/portal/communications'),
    api<PortalPending>('/v1/portal/pending'),
  ]);
  const workCount = work.requests.length + work.obligations.length + work.returned.length;
  const pending = communications.filter((c) => c.pending);
  return (
    <>
      <PageHeader
        title="Início"
        description="Contratos que o órgão liberou para você e o que ele disponibilizou por último."
      />
      {pending.length > 0 ? (
        <Card className="mb-6 border-warn-line bg-warn-soft p-4" role="status">
          <p className="font-medium text-warn-fg">
            {pending.length === 1
              ? '1 comunicação do órgão precisa da sua ciência ou resposta'
              : `${pending.length} comunicações do órgão precisam da sua ciência ou resposta`}
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {pending.slice(0, 5).map((c) => (
              <li key={c.id}>
                <Link href={`/comunicacoes/${c.id}`} className="underline">
                  {c.code} · {c.subject}
                </Link>{' '}
                (contrato {c.contractNumber}
                {c.responseDueOn ? `, prazo ${formatDate(c.responseDueOn)}` : ''})
                {c.overdue ? <span className="font-semibold"> · prazo vencido</span> : null}
              </li>
            ))}
          </ul>
          {pending.length > 5 ? (
            <Link href="/comunicacoes" className="mt-2 inline-block text-sm underline">
              Ver todas
            </Link>
          ) : null}
        </Card>
      ) : null}
      {workCount > 0 ? (
        <Card className="mb-6 border-warn-line bg-warn-soft p-4" role="status">
          <p className="font-medium text-warn-fg">
            {workCount === 1 ? '1 pendência' : `${workCount} pendências`} da sua empresa
          </p>
          <p className="mt-1 text-sm">
            {work.requests.length} solicitação(ões) do órgão, {work.obligations.length}{' '}
            obrigação(ões) a comprovar e {work.returned.length} documento(s) devolvido(s).{' '}
            <Link href="/pendencias" className="underline">
              Ver pendências
            </Link>
          </p>
        </Card>
      ) : null}
      {home.endingSoon.length > 0 ? (
        <Card className="mb-6 border-warn-line bg-warn-soft p-4" role="status">
          <p className="font-medium text-warn-fg">
            Vigência terminando nos próximos {home.warningDays} dias
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {home.endingSoon.map((c) => (
              <li key={c.id}>
                <Link href={`/contratos/${c.id}`} className="underline">
                  Contrato {c.number}
                </Link>{' '}
                termina em {formatDate(c.endsOn)}.
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <section aria-labelledby="contratos">
          <h2 id="contratos" className="mb-3 text-lg font-semibold text-heading">
            Seus contratos
          </h2>
          {home.contracts.length === 0 ? (
            <Card>
              <EmptyState
                title="Nenhum contrato liberado"
                description="O órgão ainda não liberou contratos para você, ou o acesso venceu. Procure o gestor do contrato."
              />
            </Card>
          ) : (
            <ul className="space-y-3">
              {home.contracts.map((c) => (
                <li key={c.id}>
                  <Link href={`/contratos/${c.id}`} className="block">
                    <Card className="p-4 transition-colors hover:bg-hover">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-heading">Contrato {c.number}</p>
                        <Badge tone={c.status === 'active' ? 'ok' : 'neutral'}>
                          {contractStatus(c.status)}
                        </Badge>
                      </div>
                      <p className="mt-1 line-clamp-2 text-sm text-fg-muted">{c.object}</p>
                      <p className="mt-2 text-xs text-fg-subtle">
                        {c.organizationName} · vigência {formatDate(c.startsOn)} a{' '}
                        {formatDate(c.endsOn)} · perfil {PORTAL_PROFILE_LABELS[c.profile]}
                      </p>
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="recentes">
          <h2 id="recentes" className="mb-3 text-lg font-semibold text-heading">
            Disponibilizado recentemente
          </h2>
          <Card>
            {home.recent.length === 0 ? (
              <EmptyState
                title="Nada novo"
                description="Quando o órgão disponibilizar documentos, ocorrências, medições ou alterações, eles aparecem aqui."
              />
            ) : (
              <ul className="divide-y divide-line">
                {home.recent.map((r) => (
                  <li key={`${r.resourceType}-${r.title}-${r.sharedAt}`} className="p-4 text-sm">
                    <p className="font-medium text-heading">{r.title}</p>
                    <p className="text-xs text-fg-muted">
                      {PORTAL_SHARE_RESOURCE_LABELS[r.resourceType]} ·{' '}
                      <Link href={`/contratos/${r.contractId}`} className="underline">
                        contrato {r.contractNumber}
                      </Link>{' '}
                      · {formatDateTime(r.sharedAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      </div>
    </>
  );
}
