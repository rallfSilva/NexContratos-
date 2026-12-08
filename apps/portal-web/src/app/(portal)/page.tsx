import {
  PORTAL_PROFILE_LABELS,
  PORTAL_SHARE_RESOURCE_LABELS,
  type PortalHome,
} from '@nexmind/contracts';
import { Badge, Card, EmptyState, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { api } from '@/lib/api';
import { contractStatus, formatDate, formatDateTime } from '@/lib/format';

export const metadata = { title: 'Início · Portal do Contratado' };

export default async function HomePage() {
  const home = await api<PortalHome>('/v1/portal/home');
  return (
    <>
      <PageHeader
        title="Início"
        description="Contratos que o órgão liberou para você e o que ele disponibilizou por último."
      />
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
