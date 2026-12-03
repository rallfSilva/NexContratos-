import { REPORT_KINDS, REPORT_STATUS, type ReportSummary } from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { DetailItem } from '@/components/detail-item';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { formatWhen } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { REPORT_STATUS_TONE } from '../report-list';
import { ReportRefresh } from '../report-refresh';

export const metadata = { title: 'Relatório · Fiscalização · NexContratos' };

const size = (n: number) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`;

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await load(() =>
    api<ReportSummary>(`/v1/inspection-reports/${encodeURIComponent(id)}`),
  );
  if (result.error) return <Problem error={result.error} />;
  const r = result.data;
  return (
    <>
      {r.status === 'pendente' ? <ReportRefresh /> : null}
      <Breadcrumb
        items={[
          { label: 'Fiscalização', href: '/fiscalizacao' },
          { label: 'Relatórios', href: '/fiscalizacao/relatorios' },
          { label: REPORT_KINDS[r.kind] },
        ]}
      />
      <PageHeader
        title={r.title}
        description={r.version > 1 ? `Versão ${r.version} deste relatório` : REPORT_KINDS[r.kind]}
        action={
          r.status === 'emitido' && r.file ? (
            <a href={`/fiscalizacao/relatorios/${r.id}/arquivo`} className={buttonClass('primary')}>
              Baixar PDF
            </a>
          ) : null
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-2" aria-live="polite">
        <Badge tone={REPORT_STATUS_TONE[r.status]}>{REPORT_STATUS[r.status]}</Badge>
        {r.status === 'pendente' ? (
          <span className="text-sm text-fg-muted">
            O PDF está sendo gerado. Esta tela se atualiza sozinha.
          </span>
        ) : null}
        {r.status === 'falhou' ? (
          <span className="text-sm text-critical">
            {r.statusReason ?? 'Não foi possível gerar o PDF.'} Peça a emissão de novo.
          </span>
        ) : null}
      </div>
      <Card>
        <CardHeader title="Autenticidade" />
        <dl className="grid gap-4 p-5 text-sm sm:grid-cols-2">
          <DetailItem
            label="Código de verificação"
            value={<span className="font-mono">{r.verificationCode}</span>}
          />
          {r.file ? (
            <>
              <DetailItem
                label="SHA-256 do PDF"
                value={<span className="break-all font-mono text-xs">{r.file.sha256}</span>}
              />
              <DetailItem label="Tamanho" value={size(r.file.sizeBytes)} />
            </>
          ) : null}
          {r.issuedAt ? <DetailItem label="Emitido em" value={formatWhen(r.issuedAt)} /> : null}
          <DetailItem
            label="Pedido por"
            value={`${r.requestedBy} em ${formatWhen(r.requestedAt)}`}
          />
          {r.periodStart || r.periodEnd ? (
            <DetailItem
              label="Período"
              value={`${r.periodStart ? formatDate(r.periodStart) : 'início'} a ${r.periodEnd ? formatDate(r.periodEnd) : 'hoje'}`}
            />
          ) : null}
          {r.contract ? (
            <DetailItem
              label="Contrato"
              value={
                <Link href={`/contratos/${r.contract.id}`} className="text-primary hover:underline">
                  {r.contract.number}
                </Link>
              }
            />
          ) : null}
          {r.inspectionId ? (
            <DetailItem
              label="Inspeção"
              value={
                <Link
                  href={`/fiscalizacao/inspecoes/${r.inspectionId}`}
                  className="text-primary hover:underline"
                >
                  Abrir inspeção
                </Link>
              }
            />
          ) : null}
          {r.occurrenceId ? (
            <DetailItem
              label="Ocorrência"
              value={
                <Link
                  href={`/fiscalizacao/ocorrencias/${r.occurrenceId}`}
                  className="text-primary hover:underline"
                >
                  Abrir ocorrência
                </Link>
              }
            />
          ) : null}
          {r.supersedesId ? (
            <DetailItem
              label="Versão anterior"
              value={
                <Link
                  href={`/fiscalizacao/relatorios/${r.supersedesId}`}
                  className="text-primary hover:underline"
                >
                  Abrir versão anterior
                </Link>
              }
            />
          ) : null}
        </dl>
        <p className="border-t border-line p-5 text-sm text-fg-muted">
          O documento não tem assinatura digital. Para conferir uma cópia impressa, use o código em{' '}
          <Link href="/fiscalizacao/relatorios/verificar" className="text-primary hover:underline">
            Verificar código
          </Link>
          .
        </p>
      </Card>
    </>
  );
}
