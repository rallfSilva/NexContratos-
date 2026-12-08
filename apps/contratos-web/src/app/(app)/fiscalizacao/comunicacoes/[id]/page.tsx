import {
  COMMUNICATION_KINDS,
  COMMUNICATION_STATUS,
  SEND_CHANNELS,
  type CommunicationDetail,
  type EvidenceSummary,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { DetailItem } from '@/components/detail-item';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { COMMUNICATION_STATUS_TONE, formatWhen, toLocalInput } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { addEvidence } from '../../actions';
import { EvidenceList } from '../../evidence-list';
import { EvidenceUpload } from '../../evidence-upload';
import { HistoryList } from '../../history-list';
import {
  CommunicationEditDialog,
  ReceiptDialog,
  ResponseDialog,
  ReturnDialog,
  SendDialog,
} from '../../record-dialogs';
import { communicationStep, updateCommunication } from '../actions';

export const metadata = { title: 'Comunicação · Fiscalização · NexContratos' };

const OK: Record<string, string> = {
  criada: 'Rascunho salvo. Envie para aprovação do gestor quando estiver pronto.',
  salva: 'Alterações salvas.',
  submit: 'Enviada para aprovação do gestor.',
  withdraw: 'Retirada da aprovação.',
  approve: 'Comunicação aprovada. Já pode ser enviada.',
  return: 'Comunicação devolvida para ajustes.',
  send: 'Envio registrado.',
  receipt: 'Recebimento registrado.',
  response: 'Resposta registrada.',
  cancel: 'Comunicação cancelada.',
  evidencia: 'Anexo enviado.',
  'evidencia-cancelada': 'Anexo cancelado.',
};

export default async function CommunicationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  const [me, result, evidences] = await Promise.all([
    getMe(),
    load(() => api<CommunicationDetail>(`/v1/communications/${encodeURIComponent(id)}`)),
    load(() =>
      api<{ items: EvidenceSummary[] }>(`/v1/communications/${encodeURIComponent(id)}/evidences`),
    ),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const c = result.data;
  const designated = c.myDesignationRoles.length > 0;
  const draft = can(me, 'contracts:communication:draft') && designated;
  const approve = can(me, 'contracts:communication:approve') && designated;
  const now = toLocalInput(new Date().toISOString());
  const back = `/fiscalizacao/comunicacoes/${c.id}`;
  const awaiting = ['enviada', 'recebida', 'prazo_esgotado'].includes(c.status);
  const editable = c.status === 'rascunho';
  const fromContractor = c.origin === 'contratada';
  const cancellable = !fromContractor && !['respondida', 'cancelada'].includes(c.status);

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Fiscalização', href: '/fiscalizacao' },
          { label: 'Comunicações', href: '/fiscalizacao/comunicacoes' },
          { label: `${c.number}/${c.year}` },
        ]}
      />
      <PageHeader
        title={`${fromContractor ? 'Manifestação da contratada' : 'Comunicação'} ${c.number}/${c.year}`}
        description={`${fromContractor ? 'Enviada pelo Portal do Contratado' : COMMUNICATION_KINDS[c.kind]} · contrato ${c.contract.number} · ${c.contract.supplierName}`}
        action={
          <div className="flex flex-wrap gap-2">
            {draft && editable ? (
              <>
                <ReasonAction
                  action={communicationStep}
                  fields={{ id: c.id, op: 'submit' }}
                  label="Enviar para aprovação"
                  variant="primary"
                  title="Enviar para aprovação"
                  description="O gestor do contrato aprova ou devolve. Quem redigiu não aprova o próprio texto."
                  confirmLabel="Enviar"
                  needsReason={false}
                />
                <CommunicationEditDialog
                  action={updateCommunication}
                  id={c.id}
                  initial={{
                    kind: c.kind,
                    recipientName: c.recipientName,
                    recipientEmail: c.recipientEmail,
                    subject: c.subject,
                    body: c.body,
                    responseDays: c.responseDays === null ? '' : String(c.responseDays),
                  }}
                />
              </>
            ) : null}
            {c.status === 'aguardando_aprovacao' ? (
              <>
                {approve ? (
                  <>
                    <ReasonAction
                      action={communicationStep}
                      fields={{ id: c.id, op: 'approve' }}
                      label="Aprovar"
                      variant="primary"
                      title="Aprovar a comunicação"
                      description="Depois de aprovada, o texto não muda e a comunicação pode ser enviada."
                      confirmLabel="Aprovar"
                      needsReason={false}
                    />
                    <ReturnDialog action={communicationStep} id={c.id} />
                  </>
                ) : null}
                {draft ? (
                  <ReasonAction
                    action={communicationStep}
                    fields={{ id: c.id, op: 'withdraw' }}
                    label="Retirar"
                    variant="ghost"
                    title="Retirar da aprovação"
                    description="Volta ao rascunho para ajustes."
                    confirmLabel="Retirar"
                    needsReason={false}
                  />
                ) : null}
              </>
            ) : null}
            {draft && c.status === 'aprovada' ? (
              <SendDialog
                action={communicationStep}
                id={c.id}
                hasEmail={Boolean(c.recipientEmail)}
              />
            ) : null}
            {draft && c.status === 'enviada' ? (
              <ReceiptDialog action={communicationStep} id={c.id} now={now} />
            ) : null}
            {draft && awaiting && !fromContractor ? (
              <ResponseDialog action={communicationStep} id={c.id} now={now} />
            ) : null}
            {draft && cancellable ? (
              <ReasonAction
                action={communicationStep}
                fields={{ id: c.id, op: 'cancel' }}
                label="Cancelar"
                variant="ghost"
                title="Cancelar a comunicação"
                description="O registro continua no histórico."
                confirmLabel="Cancelar comunicação"
              />
            ) : null}
          </div>
        }
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge tone={COMMUNICATION_STATUS_TONE[c.status] ?? 'neutral'}>
          {COMMUNICATION_STATUS[c.status]}
        </Badge>
        {c.overdue && c.status !== 'prazo_esgotado' ? (
          <Badge tone="critical">Prazo vencido</Badge>
        ) : null}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader
              title={c.subject}
              description={
                fromContractor
                  ? `De ${c.portalAuthor ?? 'contratada'}, pelo portal`
                  : `Para ${c.recipientName}${c.recipientEmail ? ` <${c.recipientEmail}>` : ''}`
              }
            />
            <p className="p-5 text-sm whitespace-pre-line text-fg">{c.body}</p>
          </Card>
          {c.responseText ? (
            <Card>
              <CardHeader
                title="Resposta da contratada"
                description={
                  c.responseReceivedAt
                    ? `Recebida em ${formatWhen(c.responseReceivedAt)}${c.responseBy ? `, pelo portal, de ${c.responseBy}` : ''}`
                    : undefined
                }
              />
              <p className="p-5 text-sm whitespace-pre-line text-fg">{c.responseText}</p>
            </Card>
          ) : null}
          {c.portalAttachments.length > 0 ? (
            <Card>
              <CardHeader
                title="Anexos enviados pela contratada"
                description="Envio da contratada não é aprovação: a análise segue pela fiscalização."
              />
              <ul className="divide-y divide-line">
                {c.portalAttachments.map((a) => (
                  <li key={a.id} className="flex flex-wrap justify-between gap-2 px-5 py-3 text-sm">
                    <span>
                      {a.status === 'stored' ? (
                        <a
                          href={`/fiscalizacao/comunicacoes/${c.id}/anexos-portal/${a.id}`}
                          className="text-primary hover:underline"
                        >
                          {a.name}
                        </a>
                      ) : (
                        <span>
                          {a.name}{' '}
                          <span className="text-xs text-fg-muted">
                            (
                            {a.status === 'pending'
                              ? 'em verificação antivírus'
                              : 'barrado pelo antivírus'}
                            )
                          </span>
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-fg-muted">
                      {a.sentBy} · {formatWhen(a.sentAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          <Card id="evidencias">
            <CardHeader
              title="Anexos"
              description="Ofício assinado, comprovante de protocolo, resposta digitalizada."
            />
            {draft && c.status !== 'cancelada' ? (
              <div className="border-b border-line p-5">
                <EvidenceUpload
                  action={addEvidence}
                  target="communications"
                  targetId={c.id}
                  back={back}
                />
              </div>
            ) : null}
            {evidences.data ? (
              <EvidenceList
                evidences={evidences.data.items}
                back={back}
                canCancel={draft && c.status !== 'cancelada'}
              />
            ) : null}
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Dados" />
            <dl className="grid gap-4 p-5 text-sm">
              <DetailItem
                label="Prazo de resposta"
                value={c.responseDays ? `${c.responseDays} dia(s) após o envio` : 'Sem prazo'}
              />
              {c.responseDueOn ? (
                <DetailItem label="Responder até" value={formatDate(c.responseDueOn)} />
              ) : null}
              {c.submittedAt ? (
                <DetailItem
                  label="Enviada para aprovação"
                  value={`${formatWhen(c.submittedAt)} · ${c.submittedBy ?? '—'}`}
                />
              ) : null}
              {c.approvedAt ? (
                <DetailItem
                  label="Aprovada"
                  value={`${formatWhen(c.approvedAt)} · ${c.approvedBy ?? '—'}`}
                />
              ) : null}
              {c.sentAt ? (
                <DetailItem
                  label="Enviada"
                  value={`${formatWhen(c.sentAt)}${c.sendChannel ? ` · ${SEND_CHANNELS[c.sendChannel]}` : ''}${c.sentBy ? ` · ${c.sentBy}` : ''}`}
                />
              ) : null}
              {c.receivedAt ? (
                <DetailItem label="Recebida" value={formatWhen(c.receivedAt)} />
              ) : null}
              {c.acknowledgedAt ? (
                <DetailItem
                  label="Ciência no portal"
                  value={`${formatWhen(c.acknowledgedAt)} · ${c.acknowledgedBy ?? '—'}`}
                />
              ) : null}
              {c.statusReason ? <DetailItem label="Motivo" value={c.statusReason} /> : null}
              {c.occurrence ? (
                <DetailItem
                  label="Ocorrência"
                  value={
                    <Link
                      href={`/fiscalizacao/ocorrencias/${c.occurrence.id}`}
                      className="text-primary hover:underline"
                    >
                      {c.occurrence.number}/{c.occurrence.year}
                    </Link>
                  }
                />
              ) : null}
            </dl>
          </Card>
          <HistoryList
            entries={c.history}
            labels={COMMUNICATION_STATUS}
            createdLabel="Rascunho criado"
          />
        </div>
      </div>
    </>
  );
}
