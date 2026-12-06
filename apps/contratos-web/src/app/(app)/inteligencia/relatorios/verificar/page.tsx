import { Badge, buttonClass, Card, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';

export const metadata = { title: 'Conferir código · NexContratos' };

type Verify = {
  valid: boolean;
  report: {
    title: string;
    issuedAt: string | null;
    requestedBy: string | null;
    verificationCode: string;
  } | null;
};

/** Confere o código de verificação de qualquer relatório emitido ou entregue pelo órgão. */
export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ codigo?: string }>;
}) {
  const { codigo = '' } = await searchParams;
  const code = codigo.trim().toUpperCase().slice(0, 19);
  const res = /^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/.test(code)
    ? await load(() => api<Verify>(`/v1/reports/verify/${encodeURIComponent(code)}`))
    : null;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Central de relatórios', href: '/inteligencia/relatorios' },
          { label: 'Conferir código' },
        ]}
      />
      <PageHeader
        title="Conferir código de verificação"
        description="Digite o código impresso no rodapé do relatório."
      />
      <form method="get" className="mb-6 flex items-end gap-3">
        <Field label="Código" htmlFor="codigo">
          <input
            id="codigo"
            name="codigo"
            defaultValue={codigo}
            placeholder="XXXX-XXXX-XXXX-XXXX"
            className={inputClass}
          />
        </Field>
        <button type="submit" className={buttonClass('primary')}>
          Conferir
        </button>
      </form>
      {codigo && !res ? <p className="text-sm text-critical">Código em formato inválido.</p> : null}
      {res?.data ? (
        <Card className="space-y-2 p-5 text-sm" data-testid="verify-result">
          {res.data.valid && res.data.report ? (
            <>
              <Badge tone="ok">Código válido</Badge>
              <p className="font-medium">{res.data.report.title}</p>
              <p>
                Emitido em{' '}
                {res.data.report.issuedAt ? formatDateTime(res.data.report.issuedAt) : '—'} para{' '}
                {res.data.report.requestedBy ?? '—'}
              </p>
            </>
          ) : (
            <Badge tone="critical">Nenhum relatório emitido com este código</Badge>
          )}
        </Card>
      ) : null}
    </>
  );
}
