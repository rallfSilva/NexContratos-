import {
  PNCP_ENVIRONMENT_LABELS,
  PNCP_OPERATION_KIND_LABELS,
  PNCP_OPERATION_STATUS_LABELS,
  type PncpOperation,
} from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, Field, inputClass, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { OPERATION_TONE } from '@/lib/pncp-ui';
import { authorizeOperation, cancelOperation, revalidateOperation } from '../../actions';

export const metadata = { title: 'Publicação no PNCP · NexContratos' };

const FLASH: Record<string, string> = {
  preparada: 'Publicação preparada. Confira o conteúdo e as pendências.',
  revalidada: 'Conteúdo remontado com os dados atuais.',
  autorizada: 'Envio autorizado. A plataforma envia ao PNCP e o resultado aparece aqui.',
  cancelada: 'Operação cancelada.',
};

const OPEN = ['pendencias', 'pronta', 'aguardando_autorizacao', 'autorizada', 'falha'];

/** Detalhe da operação: o que será enviado (conferência), pendências, autorização e tentativas. */
export default async function PncpOperationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const me = await getMe();
  if (!can(me, 'contracts:pncp:read')) return <Denied />;
  const res = await load(() => api<PncpOperation>(`/v1/pncp/operations/${encodeURIComponent(id)}`));
  if (res.error?.problem.status === 404 || res.error?.problem.status === 400) notFound();
  if (res.error) return <Problem error={res.error} />;
  const o = res.data;
  const blocking = o.issues.filter((i) => i.blocking);
  const warnings = o.issues.filter((i) => !i.blocking);
  const authorize = can(
    me,
    o.kind === 'excluir' ? 'contracts:pncp:delete' : 'contracts:pncp:authorize',
  );
  const prepare = can(
    me,
    o.kind === 'excluir' ? 'contracts:pncp:delete' : 'contracts:pncp:prepare',
  );
  const manualCheck =
    o.status === 'incerta' && !(o.payload as { reconcile?: unknown } | null)?.reconcile;

  return (
    <>
      <PageHeader
        title={`${PNCP_OPERATION_KIND_LABELS[o.kind]} no PNCP`}
        description={o.label}
        action={
          <div className="flex flex-wrap gap-2">
            {o.contractId ? (
              <Link href={`/contratos/${o.contractId}/pncp`} className={buttonClass('secondary')}>
                PNCP do contrato
              </Link>
            ) : null}
            <Link href="/integracoes/pncp/publicacoes" className={buttonClass('secondary')}>
              Central de publicações
            </Link>
          </div>
        }
      />
      <Flash message={sp.ok ? (FLASH[sp.ok] ?? null) : null} />
      <div className="space-y-6">
        <Card>
          <dl className="grid gap-4 p-5 sm:grid-cols-4">
            <div>
              <dt className="text-xs text-fg-muted">Situação</dt>
              <dd>
                <Badge tone={OPERATION_TONE[o.status]}>
                  {PNCP_OPERATION_STATUS_LABELS[o.status]}
                </Badge>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-fg-muted">Ambiente</dt>
              <dd>{PNCP_ENVIRONMENT_LABELS[o.environment]}</dd>
            </div>
            <div>
              <dt className="text-xs text-fg-muted">Preparada</dt>
              <dd>
                {o.preparedByName} · {formatDateTime(o.preparedAt)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-fg-muted">Autorizada</dt>
              <dd>
                {o.authorizedAt ? `${o.authorizedByName} · ${formatDateTime(o.authorizedAt)}` : '—'}
              </dd>
            </div>
          </dl>
          {o.resultMessage ? (
            <p className="border-t border-line px-5 py-3 text-sm">
              <strong>Resultado:</strong> {o.resultMessage}
              {o.httpStatus ? ` (HTTP ${o.httpStatus})` : ''}
            </p>
          ) : null}
          {o.portalUrl ? (
            <p className="border-t border-line px-5 py-3 text-sm">
              {o.controlNumber} ·{' '}
              <a
                href={o.portalUrl}
                className="text-primary underline"
                rel="noreferrer"
                target="_blank"
              >
                ver no portal do PNCP
              </a>
            </p>
          ) : null}
          {o.justification ? (
            <p className="border-t border-line px-5 py-3 text-sm">
              <strong>Justificativa:</strong> {o.justification}
            </p>
          ) : null}
        </Card>

        {o.issues.length ? (
          <Card>
            <CardHeader
              title="Pendências"
              description="As que impedem o envio precisam ser corrigidas no cadastro; depois, revalide."
            />
            <ul className="space-y-2 p-5 text-sm">
              {blocking.map((i, n) => (
                <li key={`b${n}`}>
                  <Badge tone="critical">Impede o envio</Badge> {i.message}
                </li>
              ))}
              {warnings.map((i, n) => (
                <li key={`w${n}`}>
                  <Badge tone="warn">Aviso</Badge> {i.message}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        {o.payload ? (
          <Card>
            <CardHeader
              title="Conteúdo que será enviado"
              description="A autorização vale exatamente para este conteúdo. Se o registro mudar, ele é remontado e precisa de nova autorização."
            />
            <pre
              className="max-h-[28rem] overflow-auto bg-surface-muted p-5 text-xs"
              data-testid="pncp-payload"
            >
              {JSON.stringify(o.payload, null, 2)}
            </pre>
            {o.payloadHash ? (
              <p className="px-5 pb-4 text-xs text-fg-muted">Conferência: {o.payloadHash}</p>
            ) : null}
          </Card>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {prepare && ['pendencias', 'aguardando_autorizacao', 'falha'].includes(o.status) ? (
            <ActionForm
              action={revalidateOperation}
              hidden={{ id: o.id }}
              submitLabel="Revalidar com os dados atuais"
              variant="secondary"
              className=""
            />
          ) : null}
          {prepare && (OPEN.includes(o.status) || manualCheck) ? (
            <ReasonAction
              action={cancelOperation}
              fields={{ id: o.id }}
              label={manualCheck ? 'Encerrar após conferir no portal' : 'Cancelar'}
              title="Cancelar a operação"
              description={
                manualCheck
                  ? 'Confira no portal do PNCP se o registro entrou e registre o que viu.'
                  : 'Nada é enviado. Para publicar depois, prepare de novo.'
              }
              confirmLabel="Cancelar operação"
            />
          ) : null}
        </div>

        {authorize && o.status === 'aguardando_autorizacao' && o.payloadHash ? (
          <Card>
            <CardHeader
              title="Autorizar o envio"
              description={
                o.environment === 'producao'
                  ? 'Produção: o registro fica público no PNCP. Quem preparou não pode autorizar.'
                  : 'Treinamento: o envio vai ao ambiente de testes do PNCP.'
              }
            />
            <ActionForm
              action={authorizeOperation}
              hidden={{ id: o.id, payloadHash: o.payloadHash }}
              submitLabel="Conferi o conteúdo e autorizo o envio"
              className="space-y-4 p-5"
            >
              <Field label="Observação (opcional)" htmlFor="reason">
                <input id="reason" name="reason" className={inputClass} />
              </Field>
            </ActionForm>
          </Card>
        ) : null}

        {o.attemptsLog?.length ? (
          <Card>
            <CardHeader title="Tentativas" />
            <ul className="divide-y divide-line text-sm">
              {o.attemptsLog.map((a) => (
                <li key={a.id} className="p-4">
                  {formatDateTime(a.startedAt)} · {a.step} · {a.outcome}
                  {a.httpStatus ? ` · HTTP ${a.httpStatus}` : ''}
                  {a.durationMs !== null ? ` · ${a.durationMs} ms` : ''}
                  {a.error ? <p className="text-xs text-critical-fg">{a.error}</p> : null}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </>
  );
}
