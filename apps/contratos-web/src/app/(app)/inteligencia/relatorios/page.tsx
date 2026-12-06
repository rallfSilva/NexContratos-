import {
  CENTER_REPORT_KINDS,
  type ContractList,
  type Organization,
  type Page,
  type ReportCatalog,
  type ReportIssuance,
} from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, EmptyState, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { requestReport, saveCenterTemplate } from './actions';
import { CenterReportForm } from './center-form';

export const metadata = { title: 'Central de relatórios · NexContratos' };

const TONE = { pendente: 'info', emitido: 'ok', falhou: 'critical' } as const;
const STATUS = { pendente: 'Gerando', emitido: 'Emitido', falhou: 'Falhou' } as const;

/** Central de relatórios (fase 10, tela 11): catálogo, emissão, planilhas e emissões. */
export default async function ReportCenterPage({
  searchParams,
}: {
  searchParams: Promise<{ relatorio?: string }>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:report:read')) return <Denied />;
  const [catalog, issuances, contracts, orgs] = await Promise.all([
    load(() => api<ReportCatalog>('/v1/reports/catalog')),
    load(() => api<Page<ReportIssuance>>('/v1/reports/issuances?pageSize=10')),
    load(() => api<ContractList>('/v1/contracts?limit=200&ordem=numero')),
    load(() => api<{ items: Organization[] }>('/v1/organizations')),
  ]);
  if (catalog.error) return <Problem error={catalog.error} />;
  const available = catalog.data.categories
    .flatMap((c) => c.items)
    .filter((i) => i.available && i.kind in CENTER_REPORT_KINDS);
  const kinds = Object.fromEntries(available.map((i) => [i.kind, i.title]));
  const initial = sp.relatorio && sp.relatorio in kinds ? sp.relatorio : (available[0]?.kind ?? '');
  return (
    <>
      <PageHeader
        title="Central de relatórios"
        description="Todos os relatórios do sistema num só lugar. Cada um traz só o que o seu perfil pode ver; o PDF sai com código de verificação."
        action={
          <div className="flex flex-wrap gap-2">
            {can(me, 'contracts:report:build') ? (
              <Link href="/inteligencia/relatorios/construtor" className={buttonClass('secondary')}>
                Construtor
              </Link>
            ) : null}
            <Link href="/inteligencia/relatorios/agendamentos" className={buttonClass('secondary')}>
              Modelos e agendamentos
            </Link>
            <Link href="/inteligencia/relatorios/entregas" className={buttonClass('ghost')}>
              Recebidos
            </Link>
            <Link href="/inteligencia/relatorios/verificar" className={buttonClass('ghost')}>
              Conferir código
            </Link>
          </div>
        }
      />
      {available.length ? (
        <Card className="mb-6">
          <CardHeader title="Emitir relatório" />
          <CenterReportForm
            kinds={kinds}
            initialKind={initial}
            contracts={Object.fromEntries(
              (contracts.data?.items ?? []).map((c) => [c.id, `${c.number} · ${c.supplier.name}`]),
            )}
            organizations={Object.fromEntries((orgs.data?.items ?? []).map((o) => [o.id, o.name]))}
            request={requestReport}
            saveTemplate={saveCenterTemplate}
            canBuild={can(me, 'contracts:report:build')}
          />
        </Card>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2" data-testid="report-catalog">
          {catalog.data.categories.map((c) => (
            <Card key={c.code}>
              <CardHeader title={c.title} />
              <ul className="divide-y divide-line">
                {c.items.map((i) => (
                  <li
                    key={i.kind}
                    className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
                  >
                    <span className={i.available ? 'text-fg' : 'text-fg-subtle'}>
                      {i.title}
                      <span className="ml-2 text-xs text-fg-muted">
                        {i.formats.join(' · ').toUpperCase()}
                      </span>
                    </span>
                    {!i.available ? (
                      <Badge tone="neutral">Sem acesso</Badge>
                    ) : i.href ? (
                      <Link href={i.href} className="text-primary hover:underline">
                        Emitir na área
                      </Link>
                    ) : (
                      <Link
                        href={`/inteligencia/relatorios?relatorio=${i.kind}`}
                        className="text-primary hover:underline"
                      >
                        Escolher
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
        <Card>
          <CardHeader
            title="Minhas emissões"
            description="Os 10 pedidos mais recentes, de todas as áreas."
          />
          {issuances.error ? (
            <Problem error={issuances.error} />
          ) : issuances.data.items.length === 0 ? (
            <EmptyState title="Nenhuma emissão ainda" />
          ) : (
            <ul className="divide-y divide-line" data-testid="my-issuances">
              {issuances.data.items.map((r) => (
                <li key={r.id} className="p-4 text-sm">
                  <Link
                    href={`/inteligencia/relatorios/emissoes/${r.id}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {r.title}
                  </Link>
                  <p className="text-xs text-fg-muted">
                    {formatDateTime(r.createdAt)} · código {r.verificationCode}
                  </p>
                  <Badge tone={TONE[r.status]}>{STATUS[r.status]}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
