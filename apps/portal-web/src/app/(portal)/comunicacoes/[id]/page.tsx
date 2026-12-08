import type { PortalCommunicationDetail } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { ResponseForm, SimpleAction } from '@/components/action-forms';
import { CommunicationBadges } from '@/components/communication-badges';
import { api, ApiError } from '@/lib/api';
import {
  communicationKind,
  fileStatus,
  formatBytes,
  formatDate,
  formatDateTime,
} from '@/lib/format';
import { acknowledge, respond } from '../actions';

export const metadata = { title: 'Comunicação · Portal do Contratado' };

const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

const OK: Record<string, string> = {
  ciencia: 'Ciência registrada. O órgão já vê a data e quem deu ciência.',
  resposta: 'Resposta enviada ao órgão.',
  manifestacao: 'Manifestação enviada ao gestor e aos fiscais do contrato.',
};

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{label}</dt>
      <dd className="mt-0.5 text-sm text-fg">{children}</dd>
    </div>
  );
}

export default async function CommunicationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const { id } = await params;
  const { ok } = await searchParams;
  if (!isUuid(id)) notFound();
  let c: PortalCommunicationDetail;
  try {
    c = await api<PortalCommunicationDetail>(`/v1/portal/communications/${id}`);
  } catch (error) {
    if (error instanceof ApiError && error.problem.status === 404) notFound();
    throw error;
  }
  const fromUs = c.origin === 'contratada';

  return (
    <div className="space-y-6">
      <div>
        <Link href="/comunicacoes" className="text-sm underline">
          Voltar às comunicações
        </Link>
        <PageHeader
          title={`${c.code} · ${c.subject}`}
          description={`${communicationKind(c.kind, c.origin)} · contrato ${c.contractNumber}`}
          action={<CommunicationBadges c={c} />}
        />
        {ok && OK[ok] ? (
          <p
            role="status"
            className="mb-4 rounded-lg border border-ok-line bg-ok-soft px-3 py-2 text-sm text-ok-fg"
          >
            {OK[ok]}
          </p>
        ) : null}
        <Card className="p-5">
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Item label="Contrato">
              <Link href={`/contratos/${c.contractId}`} className="underline">
                {c.contractNumber}
              </Link>
            </Item>
            <Item label={fromUs ? 'Enviada por' : 'Destinatário'}>
              {fromUs ? (c.author ?? '—') : c.recipientName}
            </Item>
            <Item label={fromUs ? 'Enviada em' : 'Recebida pelo portal em'}>
              {c.sentAt ? formatDateTime(c.sentAt) : '—'}
            </Item>
            {c.occurrence ? <Item label="Ocorrência">{c.occurrence.code}</Item> : null}
            {!fromUs ? (
              <>
                <Item label="Prazo de resposta">{formatDate(c.responseDueOn)}</Item>
                <Item label="Ciência">
                  {c.acknowledgedAt
                    ? `${formatDateTime(c.acknowledgedAt)}${c.acknowledgedBy ? `, por ${c.acknowledgedBy}` : ''}`
                    : 'Ainda não registrada'}
                </Item>
              </>
            ) : null}
          </dl>
          <div className="mt-5 border-t border-line pt-4">
            <h2 className="text-sm font-semibold text-heading">
              {fromUs ? 'Texto da manifestação' : 'Texto da comunicação'}
            </h2>
            <p className="mt-2 whitespace-pre-line text-sm text-fg">{c.body}</p>
          </div>
        </Card>
      </div>

      {c.can.acknowledge ? (
        <Card className="p-5">
          <h2 className="mb-2 text-lg font-semibold text-heading">Dar ciência</h2>
          <SimpleAction
            action={acknowledge}
            fields={{ id: c.id }}
            label="Dar ciência"
            hint="Registra que a empresa tomou conhecimento desta comunicação, com data, hora e o seu nome. Dar ciência não significa concordar."
          />
        </Card>
      ) : null}

      {c.responseText ? (
        <Card className="p-5">
          <h2 className="text-lg font-semibold text-heading">Resposta da contratada</h2>
          <p className="mt-1 text-xs text-fg-muted">
            {c.responseReceivedAt ? formatDateTime(c.responseReceivedAt) : ''}
            {c.responseBy ? `, por ${c.responseBy}` : ''}
          </p>
          <p className="mt-3 whitespace-pre-line text-sm text-fg">{c.responseText}</p>
        </Card>
      ) : null}

      {c.attachments.length > 0 ? (
        <Card className="p-5">
          <h2 className="text-lg font-semibold text-heading">Anexos enviados pela empresa</h2>
          <ul className="mt-3 divide-y divide-line">
            {c.attachments.map((a) => (
              <li
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              >
                <span>
                  {a.status === 'stored' ? (
                    <a
                      href={`/comunicacoes/${c.id}/anexos/${a.id}`}
                      className="font-medium underline"
                    >
                      {a.name}
                    </a>
                  ) : (
                    <span className="font-medium">{a.name}</span>
                  )}
                  <span className="text-xs text-fg-muted">
                    {' '}
                    · {formatBytes(a.sizeBytes)} · {formatDateTime(a.sentAt)}
                  </span>
                </span>
                <span className="text-xs text-fg-muted">{fileStatus(a.status)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {c.can.respond ? (
        <Card className="p-5">
          <h2 className="mb-3 text-lg font-semibold text-heading">Responder ao órgão</h2>
          <ResponseForm action={respond} id={c.id} />
        </Card>
      ) : null}

      <p className="text-xs text-fg-muted">
        A comunicação pelo portal não substitui intimação ou notificação formal quando o
        procedimento exigir outro meio.
      </p>
    </div>
  );
}
