import {
  DOCUMENT_REVIEW_STATUSES,
  DOCUMENT_SOURCES,
  type DocumentOverview,
} from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, EmptyState, PageHeader } from '@nexmind/ui';
import { StatCard } from '@nexmind/ui/next';
import Link from 'next/link';
import { CountChart } from '@/components/count-chart';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { DOC_MANAGE, DOC_PROCESS, DOC_READ, DOC_RETENTION, REVIEW_TONE } from '@/lib/documents-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Gestão documental · NexContratos' };

/** Central de gestão documental: indicadores do índice e atalhos (fase 10, tela 1). */
export default async function DocumentsCenterPage() {
  const me = await getMe();
  if (!can(me, DOC_READ)) return <Denied />;
  const overview = await load(() => api<DocumentOverview>('/v1/documents/overview'));
  return (
    <>
      <PageHeader
        title="Gestão documental"
        description="Todos os documentos do órgão num só índice: contratos, fornecedores, atas, fiscalização e documentos avulsos. Os arquivos continuam no cadastro de origem."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/documentos/repositorio" className={buttonClass('primary')}>
              Repositório e pesquisa
            </Link>
            {can(me, DOC_MANAGE) ? (
              <Link href="/documentos/novo" className={buttonClass('secondary')}>
                Documento avulso
              </Link>
            ) : null}
          </div>
        }
      />
      <nav aria-label="Áreas da gestão documental" className="mb-6 flex flex-wrap gap-2">
        <Link href="/documentos/categorias" className={buttonClass('ghost')}>
          Categorias e temporalidade
        </Link>
        {can(me, DOC_RETENTION) ? (
          <Link href="/documentos/temporalidade" className={buttonClass('ghost')}>
            Guarda e eliminação
          </Link>
        ) : null}
        {can(me, DOC_PROCESS) ? (
          <Link href="/documentos/processamento" className={buttonClass('ghost')}>
            Fila de processamento
          </Link>
        ) : null}
        <Link href="/calendario" className={buttonClass('ghost')}>
          Calendário institucional
        </Link>
      </nav>
      {overview.error ? <Problem error={overview.error} /> : <Panel data={overview.data} />}
    </>
  );
}

function Panel({ data }: { data: DocumentOverview }) {
  return (
    <section className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="docs-stats">
        <StatCard
          label="Documentos ativos"
          value={data.active}
          hint={`${data.total} no total · ${data.archived} arquivado(s)`}
          icon="folder"
          href="/documentos/repositorio?ciclo=ativo"
        />
        <StatCard
          label="Aguardando análise"
          value={data.pendingReview}
          hint={`${data.inReview} em análise`}
          icon="tasks"
          href="/documentos/repositorio?analise=pendente"
        />
        <StatCard
          label="A vencer"
          value={data.expiring}
          hint="Dentro da antecedência da categoria"
          icon="alert"
          href="/documentos/repositorio?validade=a_vencer"
        />
        <StatCard
          label="Vencidos"
          value={data.expired}
          hint="Validade já passou"
          icon="siren"
          href="/documentos/repositorio?validade=vencido"
        />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <CountChart
          title="Documentos por categoria"
          rows={data.byCategory.map((c) => ({ label: c.name, total: c.count }))}
          unit={['documento', 'documentos']}
          testId="docs-by-category"
          empty="Nenhum documento"
        />
        <CountChart
          title="Documentos por módulo de origem"
          rows={data.bySource.map((s) => ({ label: DOCUMENT_SOURCES[s.source], total: s.count }))}
          unit={['documento', 'documentos']}
          testId="docs-by-source"
          empty="Nenhum documento"
        />
      </div>
      <Card>
        <CardHeader title="Entradas recentes" />
        {data.latest.length === 0 ? (
          <EmptyState title="Nenhum documento no índice ainda" />
        ) : (
          <ul className="divide-y divide-line">
            {data.latest.map((d) => (
              <li key={d.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/documentos/${d.id}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {d.title}
                  </Link>
                  <p className="text-sm text-fg-muted">
                    {d.protocol} · {DOCUMENT_SOURCES[d.source]}
                    {d.contract ? ` · contrato ${d.contract.number}` : ''}
                    {d.receivedOn ? ` · recebido em ${formatDay(d.receivedOn)}` : ''}
                  </p>
                </div>
                <Badge tone={REVIEW_TONE[d.reviewStatus]}>
                  {DOCUMENT_REVIEW_STATUSES[d.reviewStatus]}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}
