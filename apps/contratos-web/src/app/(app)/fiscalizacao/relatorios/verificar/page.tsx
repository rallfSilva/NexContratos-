import {
  REPORT_KINDS,
  type ReportVerification,
  VERIFICATION_CODE_PATTERN,
} from '@nexmind/contracts';
import { buttonClass, Card, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { api } from '@/lib/api';
import { formatWhen } from '@/lib/inspection-ui';
import { load } from '@/lib/load';

export const metadata = { title: 'Verificar relatório · NexContratos' };

export default async function VerifyReportPage({
  searchParams,
}: {
  searchParams: Promise<{ codigo?: string }>;
}) {
  const { codigo } = await searchParams;
  const code = (codigo ?? '').trim().toUpperCase();
  const wellFormed = VERIFICATION_CODE_PATTERN.test(code);
  const result = wellFormed
    ? await load(() =>
        api<ReportVerification>(`/v1/inspection-reports/verify/${encodeURIComponent(code)}`),
      )
    : null;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Fiscalização', href: '/fiscalizacao' },
          { label: 'Relatórios', href: '/fiscalizacao/relatorios' },
          { label: 'Verificar' },
        ]}
      />
      <PageHeader
        title="Verificar relatório"
        description="Confira se um relatório impresso ou recebido foi emitido pelo órgão. A consulta fica registrada."
      />
      <Card className="mb-6 p-5">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <Field label="Código de verificação" htmlFor="codigo" hint="Formato XXXX-XXXX-XXXX-XXXX">
            <input
              id="codigo"
              name="codigo"
              defaultValue={code}
              autoComplete="off"
              className={`${inputClass} font-mono uppercase`}
            />
          </Field>
          <button type="submit" className={buttonClass('primary')}>
            Verificar
          </button>
        </form>
      </Card>
      {codigo !== undefined && !wellFormed ? (
        <p role="alert" className="text-sm text-critical">
          Código em formato inválido. Confira os 16 caracteres impressos no rodapé do relatório.
        </p>
      ) : null}
      {result?.error ? (
        <p role="alert" className="text-sm text-critical">
          Não foi possível verificar agora. Tente de novo em instantes.
        </p>
      ) : null}
      {result?.data && !result.data.valid ? (
        <p
          role="alert"
          className="rounded-lg border border-critical-line bg-critical-soft px-4 py-3 text-sm text-critical-fg"
        >
          Nenhum relatório emitido com este código que você possa consultar.
        </p>
      ) : null}
      {result?.data?.valid && result.data.report ? (
        <div
          role="status"
          className="rounded-lg border border-ok-line bg-ok-soft px-4 py-3 text-sm text-ok-fg"
        >
          <p className="font-medium">Relatório autêntico: {result.data.report.title}</p>
          <p>
            {REPORT_KINDS[result.data.report.kind]} · versão {result.data.report.version}
            {result.data.report.issuedAt
              ? ` · emitido em ${formatWhen(result.data.report.issuedAt)}`
              : ''}
          </p>
          {result.data.report.file ? (
            <p className="break-all font-mono text-xs">SHA-256: {result.data.report.file.sha256}</p>
          ) : null}
          {result.data.superseded ? (
            <p className="mt-2 font-medium text-warn-fg">
              Há uma emissão mais nova deste relatório. Confira se está usando a versão atual.
            </p>
          ) : null}
          <Link
            href={`/fiscalizacao/relatorios/${result.data.report.id}`}
            className="mt-2 inline-block text-primary hover:underline"
          >
            Abrir o relatório
          </Link>
        </div>
      ) : null}
    </>
  );
}
