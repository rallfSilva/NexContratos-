import {
  FINANCE_REPORT_KINDS,
  type FinanceReportSummary,
  VERIFICATION_CODE_PATTERN,
} from '@nexmind/contracts';
import { buttonClass, Card, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { api } from '@/lib/api';
import { formatWhen } from '@/lib/inspection-ui';
import { load } from '@/lib/load';

export const metadata = { title: 'Conferir relatório financeiro · NexContratos' };

export default async function VerifyFinanceReportPage({
  searchParams,
}: {
  searchParams: Promise<{ codigo?: string }>;
}) {
  const { codigo } = await searchParams;
  const code = (codigo ?? '').trim().toUpperCase();
  const wellFormed = VERIFICATION_CODE_PATTERN.test(code);
  const result = wellFormed
    ? await load(() =>
        api<{ valid: boolean; report: FinanceReportSummary | null }>(
          `/v1/finance/reports/verify/${encodeURIComponent(code)}`,
        ),
      )
    : null;
  const r = result?.data?.report;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Financeiro', href: '/financeiro' },
          { label: 'Relatórios', href: '/financeiro/relatorios' },
          { label: 'Conferir código' },
        ]}
      />
      <PageHeader
        title="Conferir relatório financeiro"
        description="Confira se um relatório financeiro impresso ou recebido foi emitido pelo órgão."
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
            Conferir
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
          Não foi possível conferir agora. Tente de novo em instantes.
        </p>
      ) : null}
      {result?.data && !result.data.valid ? (
        <p
          role="alert"
          className="rounded-lg border border-critical-line bg-critical-soft px-4 py-3 text-sm text-critical-fg"
        >
          Nenhum relatório financeiro emitido com este código que você possa consultar.
        </p>
      ) : null}
      {r ? (
        <div
          role="status"
          className="rounded-lg border border-ok-line bg-ok-soft px-4 py-3 text-sm text-ok-fg"
        >
          <p className="font-medium">
            Relatório autêntico: {r.title || FINANCE_REPORT_KINDS[r.kind]}
          </p>
          <p>
            Emitido em {formatWhen(r.issuedAt)} a pedido de {r.requestedBy ?? '—'}
            {r.contract ? ` · contrato ${r.contract.number}` : ''}.
          </p>
        </div>
      ) : null}
    </>
  );
}
