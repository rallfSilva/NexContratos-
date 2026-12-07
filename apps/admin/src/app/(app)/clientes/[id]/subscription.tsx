import { Badge, Button, Card, CardHeader, Field, Table, Td, Th } from '@nexmind/ui';
import { Input, Select } from '@nexmind/ui/next';
import type { ReactNode } from 'react';
import {
  formatBytes,
  formatCents,
  formatDate,
  INVOICE_STATUS,
  LIMIT_LABEL,
  SUBSCRIPTION_STATUS,
} from '@/lib/format';
import { can, type PlatformUser } from '@/lib/platform';
import {
  amendSubscription,
  applySubscriptionTerms,
  changeSubscriptionPlan,
  changeSubscriptionStatus,
  createSubscription,
  markInvoicePaid,
  recordInvoice,
  setAddon,
  setLimit,
} from '../actions';

export interface SubscriptionView {
  pricesVisible: boolean;
  current: {
    id: string;
    status: string;
    statusReason: string | null;
    plan: { code: string; name: string };
    startsOn: string;
    endsOn: string | null;
    daysLeft: number | null;
    milestone: number | 'expired' | null;
    procurementModality: string | null;
    processNumber: string | null;
    contractNumber: string | null;
    pncpUrl: string | null;
    signedOn: string | null;
    contractValueCents: number | null;
    monthlyValueCents: number | null;
    paymentTermDays: number;
    terms: {
      planName?: string;
      maxUsers?: number | null;
      maxStorageBytes?: number | null;
      modules?: string[];
    };
  } | null;
  events: {
    id: string;
    kind: string;
    amendmentKind: string | null;
    termNumber: string | null;
    endsOn: string | null;
    contractValueCents: number | null;
    details: Record<string, unknown>;
    reason: string | null;
    author: string | null;
    createdAt: string;
  }[];
  invoices: {
    id: string;
    invoiceNumber: string;
    competence: string;
    amountCents: number | null;
    issuedOn: string;
    dueOn: string;
    commitmentNumber: string | null;
    paidOn: string | null;
    status: string;
  }[];
  addons: { code: string; name: string; enabled: boolean; validUntil: string | null }[];
  limits: { code: string; value: number }[];
}

const MODALITY: Record<string, string> = {
  pregao_eletronico: 'Pregão eletrônico',
  dispensa: 'Dispensa',
  inexigibilidade: 'Inexigibilidade',
  adesao_ata: 'Adesão a ata',
  outra: 'Outra',
};

const AMENDMENT: Record<string, string> = {
  prorrogacao: 'Prorrogação',
  reajuste: 'Reajuste',
  acrescimo: 'Acréscimo',
  supressao: 'Supressão',
  outro: 'Outro',
};

const EVENT: Record<string, string> = {
  created: 'Registro',
  amendment: 'Termo aditivo',
  plan_changed: 'Troca de plano',
  terms_applied: 'Novos termos aplicados',
  status_changed: 'Mudança de situação',
};

const NEXT_STATUS: Record<string, string[]> = {
  trial: ['irregular', 'cancelled', 'ended'],
  active: ['irregular', 'suspended', 'cancelled', 'ended'],
  irregular: ['active', 'suspended', 'cancelled', 'ended'],
  suspended: ['active', 'irregular', 'cancelled', 'ended'],
};

function Reason({ id }: { id: string }) {
  return (
    <Field label="Motivo" htmlFor={id}>
      <Input id={id} name="reason" required minLength={10} />
    </Field>
  );
}

function ActionForm({
  title,
  action,
  children,
  submitLabel,
}: {
  title: string;
  action: (fd: FormData) => Promise<void>;
  children: ReactNode;
  submitLabel: string;
}) {
  return (
    <details className="rounded-md border border-line p-4">
      <summary className="cursor-pointer font-medium">{title}</summary>
      <form action={action} className="mt-4 grid gap-3 md:grid-cols-3">
        {children}
        <div className="md:col-span-3">
          <Button type="submit" variant="secondary">
            {submitLabel}
          </Button>
        </div>
      </form>
    </details>
  );
}

function milestoneBadge(m: number | 'expired' | null) {
  if (m === null) return null;
  return m === 'expired' ? (
    <Badge tone="critical">Vigência vencida</Badge>
  ) : (
    <Badge tone={m <= 30 ? 'critical' : 'warn'}>Vence em até {m} dias</Badge>
  );
}

/**
 * Assinatura como espelho da contratação pública (pregão, dispensa, inexigibilidade ou adesão a
 * ata): dados do contrato, aditivos, notas fiscais e pagamentos registrados à mão, módulos
 * adicionais e limites extras. Nada aqui cobra nem suspende o órgão.
 */
export function SubscriptionSection({
  tenantId,
  view,
  plans,
  modules,
  user,
}: {
  tenantId: string;
  view: SubscriptionView;
  plans: { code: string; name: string; isActive: boolean }[];
  modules: { code: string; name: string }[];
  user: PlatformUser;
}) {
  const manage = can(user, 'platform:subscriptions:manage');
  const c = view.current;
  const hidden = (
    <>
      <input type="hidden" name="tenantId" value={tenantId} />
      {c ? <input type="hidden" name="id" value={c.id} /> : null}
    </>
  );
  const activePlans = plans.filter((p) => p.isActive);
  const contractable = !c || c.status === 'trial';
  const inPlan = new Set(c?.terms.modules ?? []);

  return (
    <div className="mb-6 space-y-6">
      <Card>
        <CardHeader
          title="Assinatura e contratação"
          description="Espelho do contrato do órgão com a NexMind. Não há cobrança automática."
          action={c ? milestoneBadge(c.milestone) : null}
        />
        {c ? (
          <dl className="grid gap-4 p-5 text-sm md:grid-cols-4">
            <div>
              <dt className="text-fg-muted">Plano</dt>
              <dd className="font-medium">{c.plan.name}</dd>
            </div>
            <div>
              <dt className="text-fg-muted">Situação</dt>
              <dd>
                <Badge tone={SUBSCRIPTION_STATUS[c.status]?.tone ?? 'neutral'}>
                  {SUBSCRIPTION_STATUS[c.status]?.label ?? c.status}
                </Badge>
                {c.statusReason ? (
                  <p className="mt-1 text-xs text-fg-muted">{c.statusReason}</p>
                ) : null}
              </dd>
            </div>
            <div>
              <dt className="text-fg-muted">Vigência</dt>
              <dd>
                {formatDate(c.startsOn)} a {c.endsOn ? formatDate(c.endsOn) : 'sem término'}
              </dd>
            </div>
            <div>
              <dt className="text-fg-muted">Modalidade</dt>
              <dd>{c.procurementModality ? MODALITY[c.procurementModality] : 'Avaliação'}</dd>
            </div>
            <div>
              <dt className="text-fg-muted">Processo</dt>
              <dd>{c.processNumber ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-fg-muted">Contrato ou ata</dt>
              <dd>
                {c.contractNumber ?? '—'}
                {c.pncpUrl ? (
                  <a
                    href={c.pncpUrl}
                    className="ml-2 text-heading underline"
                    rel="noreferrer"
                    target="_blank"
                  >
                    PNCP
                  </a>
                ) : null}
              </dd>
            </div>
            <div>
              <dt className="text-fg-muted">Valor global</dt>
              <dd className="tabular-nums">
                {view.pricesVisible ? formatCents(c.contractValueCents) : 'Restrito'}
              </dd>
            </div>
            <div>
              <dt className="text-fg-muted">Valor mensal</dt>
              <dd className="tabular-nums">
                {view.pricesVisible ? formatCents(c.monthlyValueCents) : 'Restrito'}
              </dd>
            </div>
            <div>
              <dt className="text-fg-muted">Usuários contratados</dt>
              <dd className="tabular-nums">{c.terms.maxUsers ?? 'Ilimitado'}</dd>
            </div>
            <div>
              <dt className="text-fg-muted">Armazenamento contratado</dt>
              <dd>{formatBytes(c.terms.maxStorageBytes ?? null)}</dd>
            </div>
            <div>
              <dt className="text-fg-muted">Prazo de pagamento</dt>
              <dd>{c.paymentTermDays} dias após a emissão da NF</dd>
            </div>
            <div>
              <dt className="text-fg-muted">Módulos do plano</dt>
              <dd>{c.terms.modules?.length ?? 0}</dd>
            </div>
          </dl>
        ) : (
          <p className="p-5 text-sm text-fg-muted">Sem assinatura.</p>
        )}

        {manage ? (
          <div className="space-y-3 border-t border-line p-5 text-sm">
            {contractable ? (
              <ActionForm
                title="Registrar contratação"
                action={createSubscription}
                submitLabel="Registrar contratação"
              >
                {hidden}
                <Field label="Plano" htmlFor="sub-plan">
                  <Select id="sub-plan" name="planCode" defaultValue={c?.plan.code}>
                    {activePlans.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Modalidade" htmlFor="sub-modality">
                  <Select id="sub-modality" name="procurementModality">
                    {Object.entries(MODALITY).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Nº do processo" htmlFor="sub-process">
                  <Input id="sub-process" name="processNumber" required />
                </Field>
                <Field label="Nº do contrato ou da ata" htmlFor="sub-contract">
                  <Input id="sub-contract" name="contractNumber" required />
                </Field>
                <Field label="Link no PNCP (opcional)" htmlFor="sub-pncp">
                  <Input
                    id="sub-pncp"
                    name="pncpUrl"
                    type="url"
                    placeholder="https://pncp.gov.br/..."
                  />
                </Field>
                <Field label="Assinado em" htmlFor="sub-signed">
                  <Input id="sub-signed" name="signedOn" type="date" required />
                </Field>
                <Field label="Início da vigência" htmlFor="sub-start">
                  <Input id="sub-start" name="startsOn" type="date" required />
                </Field>
                <Field label="Fim da vigência" htmlFor="sub-end">
                  <Input id="sub-end" name="endsOn" type="date" required />
                </Field>
                <Field label="Valor global (R$)" htmlFor="sub-value">
                  <Input id="sub-value" name="contractValue" inputMode="decimal" required />
                </Field>
                <Field label="Valor mensal (R$)" htmlFor="sub-monthly">
                  <Input id="sub-monthly" name="monthlyValue" inputMode="decimal" />
                </Field>
                <Field label="Prazo de pagamento (dias)" htmlFor="sub-term">
                  <Input
                    id="sub-term"
                    name="paymentTermDays"
                    type="number"
                    min={1}
                    max={180}
                    defaultValue={30}
                  />
                </Field>
                <Reason id="sub-reason" />
              </ActionForm>
            ) : null}
            {c && c.status !== 'trial' && NEXT_STATUS[c.status] ? (
              <ActionForm
                title="Registrar termo aditivo"
                action={amendSubscription}
                submitLabel="Registrar aditivo"
              >
                {hidden}
                <Field label="Tipo" htmlFor="am-kind">
                  <Select id="am-kind" name="amendmentKind">
                    {Object.entries(AMENDMENT).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Nº do termo" htmlFor="am-term">
                  <Input id="am-term" name="termNumber" required />
                </Field>
                <Field label="Assinado em" htmlFor="am-signed">
                  <Input id="am-signed" name="signedOn" type="date" required />
                </Field>
                <Field label="Nova vigência até" htmlFor="am-end">
                  <Input id="am-end" name="endsOn" type="date" />
                </Field>
                <Field label="Novo valor global (R$)" htmlFor="am-value">
                  <Input id="am-value" name="contractValue" inputMode="decimal" />
                </Field>
                <Field label="Novo valor mensal (R$)" htmlFor="am-monthly">
                  <Input id="am-monthly" name="monthlyValue" inputMode="decimal" />
                </Field>
                <Reason id="am-reason" />
              </ActionForm>
            ) : null}
            {c && NEXT_STATUS[c.status] ? (
              <>
                <ActionForm
                  title="Trocar plano"
                  action={changeSubscriptionPlan}
                  submitLabel="Trocar plano"
                >
                  {hidden}
                  <Field label="Novo plano" htmlFor="cp-plan">
                    <Select id="cp-plan" name="planCode">
                      {activePlans
                        .filter((p) => p.code !== c.plan.code)
                        .map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.name}
                          </option>
                        ))}
                    </Select>
                  </Field>
                  <Reason id="cp-reason" />
                </ActionForm>
                <ActionForm
                  title="Aplicar os termos atuais do plano"
                  action={applySubscriptionTerms}
                  submitLabel="Aplicar termos"
                >
                  {hidden}
                  <p className="text-fg-muted md:col-span-3">
                    Editar um plano não muda esta assinatura. Use esta ação quando o órgão aceitar
                    os limites e módulos atuais do plano.
                  </p>
                  <Reason id="at-reason" />
                </ActionForm>
                <ActionForm
                  title="Mudar a situação da assinatura"
                  action={changeSubscriptionStatus}
                  submitLabel="Mudar situação"
                >
                  {hidden}
                  <Field label="Nova situação" htmlFor="ss-status">
                    <Select id="ss-status" name="status">
                      {NEXT_STATUS[c.status]!.map((s) => (
                        <option key={s} value={s}>
                          {SUBSCRIPTION_STATUS[s]?.label ?? s}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Reason id="ss-reason" />
                  <p className="text-xs text-fg-muted md:col-span-3">
                    A situação da assinatura não suspende o órgão. Para isso, mude a situação do
                    cliente.
                  </p>
                </ActionForm>
              </>
            ) : null}
          </div>
        ) : null}
      </Card>

      {view.events.length > 0 ? (
        <Card>
          <CardHeader title="Histórico da assinatura" description="Só de inserção." />
          <Table>
            <caption className="sr-only">Histórico da assinatura</caption>
            <thead>
              <tr>
                <Th>Data</Th>
                <Th>Evento</Th>
                <Th>Detalhe</Th>
                <Th>Motivo</Th>
                <Th>Autor</Th>
              </tr>
            </thead>
            <tbody>
              {view.events.map((e) => (
                <tr key={e.id}>
                  <Td>{formatDate(e.createdAt.slice(0, 10))}</Td>
                  <Td>
                    {EVENT[e.kind] ?? e.kind}
                    {e.amendmentKind ? ` · ${AMENDMENT[e.amendmentKind]}` : ''}
                  </Td>
                  <Td className="text-xs">
                    {e.termNumber ? <p>{e.termNumber}</p> : null}
                    {e.endsOn ? <p>Vigência até {formatDate(e.endsOn)}</p> : null}
                    {e.contractValueCents !== null ? (
                      <p>{formatCents(e.contractValueCents)}</p>
                    ) : null}
                    {typeof e.details.to === 'string' ? (
                      <p>
                        {SUBSCRIPTION_STATUS[String(e.details.from)]?.label ??
                          String(e.details.from ?? '')}{' '}
                        → {SUBSCRIPTION_STATUS[e.details.to]?.label ?? e.details.to}
                      </p>
                    ) : null}
                  </Td>
                  <Td className="text-xs">{e.reason ?? '—'}</Td>
                  <Td className="text-xs">{e.author ?? 'Rotina diária'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}

      {c ? (
        <Card>
          <CardHeader
            title="Notas fiscais e pagamentos"
            description="Registro manual da NexMind. Não interfere no financeiro do órgão."
          />
          {view.invoices.length === 0 ? (
            <p className="p-5 text-sm text-fg-muted">Nenhuma nota registrada.</p>
          ) : (
            <Table>
              <caption className="sr-only">Notas fiscais</caption>
              <thead>
                <tr>
                  <Th>NF</Th>
                  <Th>Competência</Th>
                  <Th>Valor</Th>
                  <Th>Emissão</Th>
                  <Th>Vencimento</Th>
                  <Th>Empenho</Th>
                  <Th>Situação</Th>
                </tr>
              </thead>
              <tbody>
                {view.invoices.map((i) => (
                  <tr key={i.id}>
                    <Td>{i.invoiceNumber}</Td>
                    <Td>
                      {i.competence.slice(5, 7)}/{i.competence.slice(0, 4)}
                    </Td>
                    <Td className="tabular-nums">
                      {view.pricesVisible ? formatCents(i.amountCents) : 'Restrito'}
                    </Td>
                    <Td>{formatDate(i.issuedOn)}</Td>
                    <Td>{formatDate(i.dueOn)}</Td>
                    <Td>{i.commitmentNumber ?? '—'}</Td>
                    <Td>
                      <Badge tone={INVOICE_STATUS[i.status]?.tone ?? 'neutral'}>
                        {INVOICE_STATUS[i.status]?.label ?? i.status}
                      </Badge>
                      {i.paidOn ? (
                        <p className="text-xs text-fg-muted">em {formatDate(i.paidOn)}</p>
                      ) : null}
                      {manage && !i.paidOn ? (
                        <form action={markInvoicePaid} className="mt-2 flex flex-col gap-1">
                          {hidden}
                          <input type="hidden" name="invoiceId" value={i.id} />
                          <Input
                            name="paidOn"
                            type="date"
                            required
                            aria-label="Data do pagamento"
                          />
                          <Input
                            name="reason"
                            required
                            minLength={10}
                            placeholder="Como o pagamento foi confirmado"
                            aria-label="Motivo"
                          />
                          <Button type="submit" variant="secondary">
                            Registrar pagamento
                          </Button>
                        </form>
                      ) : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {manage ? (
            <div className="border-t border-line p-5 text-sm">
              <ActionForm
                title="Registrar nota fiscal"
                action={recordInvoice}
                submitLabel="Registrar nota"
              >
                {hidden}
                <Field label="Nº da NF" htmlFor="nf-number">
                  <Input id="nf-number" name="invoiceNumber" required />
                </Field>
                <Field label="Competência" htmlFor="nf-competence">
                  <Input id="nf-competence" name="competence" type="month" required />
                </Field>
                <Field label="Valor (R$)" htmlFor="nf-amount">
                  <Input id="nf-amount" name="amount" inputMode="decimal" required />
                </Field>
                <Field label="Emitida em" htmlFor="nf-issued">
                  <Input id="nf-issued" name="issuedOn" type="date" required />
                </Field>
                <Field label="Nº do empenho (opcional)" htmlFor="nf-commitment">
                  <Input id="nf-commitment" name="commitmentNumber" />
                </Field>
                <Field label="Paga em (opcional)" htmlFor="nf-paid">
                  <Input id="nf-paid" name="paidOn" type="date" />
                </Field>
              </ActionForm>
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <CardHeader
          title="Módulos adicionais e limites extras"
          description="Fora do plano, com motivo e trilha. Valem até a validade informada."
        />
        <div className="grid gap-6 p-5 text-sm lg:grid-cols-2">
          <div className="space-y-2">
            <p className="font-medium">Módulos adicionais</p>
            {view.addons.length === 0 ? (
              <p className="text-fg-muted">Nenhum.</p>
            ) : (
              <ul className="space-y-1">
                {view.addons.map((a) => (
                  <li key={a.code} className="flex justify-between gap-2">
                    <span>{a.name}</span>
                    <span className="text-fg-muted">
                      {a.enabled ? 'Ativo' : 'Desativado'}
                      {a.validUntil ? ` até ${formatDate(a.validUntil)}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {manage ? (
              <ActionForm
                title="Incluir ou alterar adicional"
                action={setAddon}
                submitLabel="Salvar adicional"
              >
                {hidden}
                <Field label="Módulo" htmlFor="ad-code">
                  <Select id="ad-code" name="code">
                    {modules
                      .filter((m) => !inPlan.has(m.code))
                      .map((m) => (
                        <option key={m.code} value={m.code}>
                          {m.name}
                        </option>
                      ))}
                  </Select>
                </Field>
                <Field label="Situação" htmlFor="ad-enabled">
                  <Select id="ad-enabled" name="enabled">
                    <option value="true">Ativo</option>
                    <option value="false">Desativado</option>
                  </Select>
                </Field>
                <Field label="Válido até (opcional)" htmlFor="ad-until">
                  <Input id="ad-until" name="validUntil" type="date" />
                </Field>
                <Reason id="ad-reason" />
              </ActionForm>
            ) : null}
          </div>
          <div className="space-y-2">
            <p className="font-medium">Limites próprios do cliente</p>
            {view.limits.length === 0 ? (
              <p className="text-fg-muted">Segue os limites do plano.</p>
            ) : (
              <ul className="space-y-1">
                {view.limits.map((l) => (
                  <li key={l.code} className="flex justify-between">
                    <span>{LIMIT_LABEL[l.code] ?? l.code}</span>
                    <span className="tabular-nums">{l.value.toLocaleString('pt-BR')}</span>
                  </li>
                ))}
              </ul>
            )}
            {manage ? (
              <ActionForm title="Definir limite" action={setLimit} submitLabel="Salvar limite">
                {hidden}
                <Field label="Limite" htmlFor="lm-code">
                  <Select id="lm-code" name="code">
                    {Object.entries(LIMIT_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Valor (vazio volta ao plano)" htmlFor="lm-value">
                  <Input id="lm-value" name="value" type="number" min={1} />
                </Field>
                <Reason id="lm-reason" />
              </ActionForm>
            ) : null}
          </div>
        </div>
      </Card>
    </div>
  );
}
