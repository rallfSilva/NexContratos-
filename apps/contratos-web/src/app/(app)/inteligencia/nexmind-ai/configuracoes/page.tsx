import {
  AI_BLOCK_REASON_LABELS,
  AI_FEATURE_LABELS,
  AI_INDEX_STATUS_LABELS,
  type AiIndexOverview,
  AI_REQUEST_STATUS_LABELS,
  type AiFeatureName,
  type AiSettingsView,
  type AiStatus,
  type AiTerms,
  type AiUsageSummary,
} from '@nexmind/contracts';
import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { acceptAiTerms, reindexDocuments, saveAiSettings } from './actions';

export const metadata = { title: 'Configurações do NexMind AI · NexContratos' };

const FLASH: Record<string, string> = {
  config: 'Configuração salva.',
  termo: 'Termo aceito. O aceite ficou registrado na auditoria.',
  reindexacao: 'Indexação pedida. Os documentos entram na fila em segundo plano.',
};

const reais = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const decimal = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

/**
 * Configuração do NexMind AI pelo órgão (fase 12): situação do serviço, termo de uso,
 * funcionalidades, limites de custo, retenção das conversas e consumo do mês.
 */
export default async function AiSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; mes?: string }>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:ai:configure') || !me.modules.includes('contracts.ai')) {
    return <Denied />;
  }
  const month = sp.mes && /^\d{4}-\d{2}$/.test(sp.mes) ? sp.mes : undefined;
  const [status, settings, terms, usage, index] = await Promise.all([
    load(() => api<AiStatus>('/v1/ai/status')),
    load(() => api<AiSettingsView>('/v1/ai/settings')),
    load(() => api<AiTerms>('/v1/ai/terms')),
    load(() => api<AiUsageSummary>(`/v1/ai/usage${month ? `?month=${month}` : ''}`)),
    load(() => api<AiIndexOverview>('/v1/ai/documents/index')),
  ]);
  if (settings.error) return <Problem error={settings.error} />;
  if (status.error) return <Problem error={status.error} />;
  if (terms.error) return <Problem error={terms.error} />;
  const s = settings.data;
  const st = status.data;

  return (
    <>
      <PageHeader
        title="Configurações do NexMind AI"
        description="Assistente e análises de contratos e documentos com inteligência artificial. A IA sugere; quem decide e assina é sempre a pessoa responsável. Documentos sigilosos nunca são enviados."
      />
      <Flash message={sp.ok ? (FLASH[sp.ok] ?? null) : null} />
      <div className="space-y-6">
        <Card>
          <CardHeader title="Situação do serviço" />
          <dl className="grid gap-4 p-5 sm:grid-cols-4">
            <Item label="Situação">
              {st.blockedReason ? (
                <Badge tone="warn">{AI_BLOCK_REASON_LABELS[st.blockedReason]}</Badge>
              ) : (
                <Badge tone="ok">Disponível</Badge>
              )}
            </Item>
            <Item label="Geração de texto">
              {st.textConfigured ? 'configurada' : 'pendente de configuração'}
            </Item>
            <Item label="Busca por sentido">
              {st.embeddingConfigured ? 'configurada' : 'pendente de configuração'}
            </Item>
            <Item label="Termo de uso">
              {s.termsCurrent
                ? `aceito em ${formatDateTime(s.termsAcceptedAt!)}${s.termsAcceptedBy ? ` por ${s.termsAcceptedBy.name}` : ''}`
                : 'não aceito'}
            </Item>
          </dl>
          {st.blockedMessage ? (
            <p className="border-t border-line px-5 py-3 text-sm text-fg-muted">
              {st.blockedMessage}
            </p>
          ) : null}
          {s.platformBlocked ? (
            <p className="border-t border-line px-5 py-3 text-sm text-critical-fg">
              Suspenso pela NexMind: {s.platformBlockedReason}
            </p>
          ) : null}
        </Card>

        <Card>
          <CardHeader
            title={terms.data.title}
            description={`Versão ${terms.data.version}. A administração do órgão aceita uma vez; uma nova versão pede novo aceite.`}
          />
          <div className="space-y-3 p-5 text-sm">
            {terms.data.paragraphs.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
          {s.termsCurrent ? null : (
            <ActionForm
              action={acceptAiTerms}
              hidden={{ version: terms.data.version }}
              submitLabel="Aceitar o termo"
              className="space-y-3 border-t border-line p-5"
            >
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="confirm" /> Li o termo e aceito em nome do órgão.
              </label>
            </ActionForm>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Funcionalidades e limites"
            description="Sem orçamento mensal nenhuma chamada é feita. Ao atingir o limite, o serviço para até o mês seguinte."
          />
          <ActionForm
            action={saveAiSettings}
            submitLabel="Salvar configuração"
            className="space-y-4 p-5"
          >
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Funcionalidades ligadas</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {(Object.keys(AI_FEATURE_LABELS) as AiFeatureName[]).map((f) => (
                  <label key={f} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="features"
                      value={f}
                      defaultChecked={s.features.includes(f)}
                    />
                    {AI_FEATURE_LABELS[f]}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Orçamento mensal do órgão (R$)" htmlFor="monthlyBudgetBrl">
                <input
                  id="monthlyBudgetBrl"
                  name="monthlyBudgetBrl"
                  inputMode="decimal"
                  defaultValue={decimal(s.monthlyBudgetBrl)}
                  className={inputClass}
                />
              </Field>
              <Field label="Limite mensal por pessoa (R$, opcional)" htmlFor="perUserMonthlyBrl">
                <input
                  id="perUserMonthlyBrl"
                  name="perUserMonthlyBrl"
                  inputMode="decimal"
                  defaultValue={s.perUserMonthlyBrl === null ? '' : decimal(s.perUserMonthlyBrl)}
                  className={inputClass}
                />
              </Field>
              <Field label="Pedidos por pessoa por minuto" htmlFor="perUserPerMinute">
                <input
                  id="perUserPerMinute"
                  name="perUserPerMinute"
                  type="number"
                  min={1}
                  max={120}
                  defaultValue={s.perUserPerMinute}
                  className={inputClass}
                />
              </Field>
              <Field label="Documentos de acesso restrito" htmlFor="allowRestricted">
                <select
                  id="allowRestricted"
                  name="allowRestricted"
                  defaultValue={String(s.allowRestricted)}
                  className={inputClass}
                >
                  <option value="false">Não enviar à IA (recomendado)</option>
                  <option value="true">Enviar, para quem já tem acesso a eles</option>
                </select>
              </Field>
              <Field label="Guardar conversas por (dias)" htmlFor="conversationRetentionDays">
                <input
                  id="conversationRetentionDays"
                  name="conversationRetentionDays"
                  type="number"
                  min={0}
                  max={365}
                  defaultValue={s.conversationRetentionDays}
                  className={inputClass}
                />
              </Field>
            </div>
            <p className="text-xs text-fg-muted">
              Documentos sigilosos nunca são enviados, qualquer que seja a configuração. Com zero
              dias, as conversas não são guardadas depois de encerradas.
            </p>
          </ActionForm>
        </Card>

        <IndexCard index={index} />

        <UsageCard usage={usage} />
      </div>
    </>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

const REINDEX: [string, string][] = [
  ['pendentes', 'Indexar pendentes'],
  ['falhas', 'Tentar de novo as falhas'],
  ['modelo', 'Refazer pelo modelo atual'],
  ['todos', 'Reindexar tudo'],
];

function IndexCard({ index }: { index: Awaited<ReturnType<typeof load<AiIndexOverview>>> }) {
  if (index.error) return <Problem error={index.error} />;
  const o = index.data;
  const count = (s: keyof typeof AI_INDEX_STATUS_LABELS) =>
    o.byStatus.find((b) => b.status === s)?.documents ?? 0;
  return (
    <Card>
      <CardHeader
        title="Indexação dos documentos"
        description="Base da busca por sentido e das respostas do assistente. Sigilosos entram só na busca por palavras; restritos também, a menos que o órgão permita."
      />
      <dl className="grid gap-4 p-5 sm:grid-cols-6">
        <Item label="Indexados">{count('indexado')}</Item>
        <Item label="Só por palavras">{count('somente_texto')}</Item>
        <Item label="Pendentes">{count('pendente') + o.notQueued}</Item>
        <Item label="Sem texto">{count('sem_texto')}</Item>
        <Item label="Com falha">{count('falha')}</Item>
        <Item label="Modelo">
          {o.embeddingConfigured ? o.embeddingModel : 'pendente de configuração'}
        </Item>
      </dl>
      {o.outdatedChunks > 0 ? (
        <p className="border-t border-line px-5 py-3 text-sm text-fg-muted">
          {o.outdatedChunks} trecho(s) foram indexados com outro modelo e precisam ser refeitos.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2 border-t border-line p-5">
        {REINDEX.map(([scope, label]) => (
          <ActionForm
            key={scope}
            action={reindexDocuments}
            hidden={{ scope }}
            submitLabel={label}
            variant="secondary"
            className="inline"
          />
        ))}
      </div>
      {o.failures.length ? (
        <div className="border-t border-line p-5">
          <h3 className="mb-2 text-sm font-semibold">Pendências e falhas recentes</h3>
          <ul className="space-y-1 text-sm">
            {o.failures.map((f) => (
              <li key={f.documentId}>
                <span className="font-medium">{f.protocol}</span> · {f.title} ·{' '}
                {AI_INDEX_STATUS_LABELS[f.status]}
                {f.detail ? <span className="text-fg-muted"> · {f.detail}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

function UsageCard({ usage }: { usage: Awaited<ReturnType<typeof load<AiUsageSummary>>> }) {
  if (usage.error) return <Problem error={usage.error} />;
  const u = usage.data;
  const pct = u.budgetBrl > 0 ? Math.min(100, Math.round((u.spentBrl / u.budgetBrl) * 100)) : 0;
  return (
    <Card>
      <CardHeader
        title={`Consumo de ${u.month.slice(5)}/${u.month.slice(0, 4)}`}
        description="Só contagem e custo: o texto das perguntas e respostas não aparece aqui."
      />
      <dl className="grid gap-4 p-5 sm:grid-cols-4">
        <Item label="Gasto no mês">
          {reais.format(u.spentBrl)} de {reais.format(u.budgetBrl)} ({pct}%)
        </Item>
        <Item label="Pedidos concluídos">{u.requests}</Item>
        <Item label="Erros do provedor">{u.errors}</Item>
        <Item label="Barrados antes do envio">{u.blocked}</Item>
      </dl>
      {u.recent.length === 0 ? (
        <EmptyState title="Nenhum uso neste mês" />
      ) : (
        <div className="space-y-3 border-t border-line p-5">
          <h3 className="text-sm font-semibold">Por pessoa</h3>
          <Table>
            <thead>
              <tr>
                <Th>Pessoa</Th>
                <Th className="text-right">Pedidos</Th>
                <Th className="text-right">Custo</Th>
              </tr>
            </thead>
            <tbody>
              {u.byPerson.map((p) => (
                <tr key={p.userId ?? 'sistema'}>
                  <Td>{p.name}</Td>
                  <Td className="text-right">{p.requests}</Td>
                  <Td className="text-right">{reais.format(p.costBrl)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <h3 className="text-sm font-semibold">Últimos pedidos</h3>
          <Table>
            <thead>
              <tr>
                <Th>Quando</Th>
                <Th>Funcionalidade</Th>
                <Th>Pessoa</Th>
                <Th>Situação</Th>
                <Th className="text-right">Custo</Th>
              </tr>
            </thead>
            <tbody>
              {u.recent.map((r) => (
                <tr key={r.id}>
                  <Td>{formatDateTime(r.createdAt)}</Td>
                  <Td>{AI_FEATURE_LABELS[r.feature]}</Td>
                  <Td>{r.person ?? '—'}</Td>
                  <Td>
                    {AI_REQUEST_STATUS_LABELS[r.status]}
                    {r.errorKind && r.errorKind in AI_BLOCK_REASON_LABELS
                      ? ` · ${AI_BLOCK_REASON_LABELS[r.errorKind as keyof typeof AI_BLOCK_REASON_LABELS]}`
                      : ''}
                  </Td>
                  <Td className="text-right">{reais.format(r.costBrl)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </Card>
  );
}
