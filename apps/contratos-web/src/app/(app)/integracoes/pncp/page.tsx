import {
  PNCP_AUTHORIZATION_BASIS_LABELS,
  PNCP_CHECK_RESULTS,
  PNCP_CONNECTION_STATUSES,
  PNCP_DOMAIN_LABELS,
  PNCP_ENVIRONMENT_LABELS,
  PNCP_MAPPED_DOMAINS,
  type Organization,
  type PncpAuthorization,
  type PncpConnection,
  type PncpDomainValue,
  type PncpHealthCheck,
  type PncpMappings,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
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
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatCnpj, formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { CHECK_TONE, CONNECTION_TONE, yesNo } from '@/lib/pncp-ui';
import {
  createAuthorization,
  refreshDomains,
  requestHealthCheck,
  revokeAuthorization,
  saveMapping,
  updateConnection,
} from './actions';

export const metadata = { title: 'Integração PNCP · NexContratos' };

const TABS = {
  conexao: 'Conexão',
  autorizacoes: 'Autorizações das entidades',
  correspondencias: 'Correspondências e tabelas',
};

const FLASH: Record<string, string> = {
  conexao: 'Configuração salva.',
  teste: 'Teste de conexão pedido. O resultado aparece aqui em instantes.',
  autorizacao: 'Autorização registrada.',
  revogada: 'Autorização revogada.',
  correspondencia: 'Correspondência salva.',
  dominios: 'Atualização das tabelas do PNCP pedida.',
};

/** Configuração da integração com o PNCP (fase 11): conexão, autorizações e correspondências. */
export default async function PncpSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ aba?: string; ok?: string }>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:pncp:read') || !me.modules.includes('contracts.pncp')) return <Denied />;
  const tab = sp.aba && sp.aba in TABS ? sp.aba : 'conexao';
  const configure = can(me, 'contracts:pncp:configure');
  const connection = await load(() => api<PncpConnection>('/v1/pncp/connection'));
  if (connection.error) return <Problem error={connection.error} />;
  const c = connection.data;

  return (
    <>
      <PageHeader
        title="Integração PNCP"
        description={`Publicação no Portal Nacional de Contratações Públicas de contratos, termos, documentos, atas e instrumentos de cobrança. Manual de integração ${c.manualVersion}. A credencial é da plataforma NexMind e não fica com o órgão.`}
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/integracoes/pncp/publicacoes" className={buttonClass('secondary')}>
              Central de publicações
            </Link>
            {can(me, 'contracts:pncp:consult') ? (
              <Link href="/integracoes/pncp/consulta" className={buttonClass('secondary')}>
                Consulta e importação
              </Link>
            ) : null}
          </div>
        }
      />
      <Flash message={sp.ok ? (FLASH[sp.ok] ?? null) : null} />
      <nav
        aria-label="Abas da integração"
        className="mb-4 flex flex-wrap gap-1 border-b border-line"
      >
        {Object.entries(TABS).map(([k, l]) => (
          <Link
            key={k}
            href={`/integracoes/pncp?aba=${k}`}
            aria-current={k === tab ? 'page' : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${
              k === tab
                ? 'border-primary font-semibold text-fg'
                : 'border-transparent text-fg-muted hover:text-fg'
            }`}
          >
            {l}
          </Link>
        ))}
      </nav>
      {tab === 'conexao' ? <ConnectionTab c={c} configure={configure} /> : null}
      {tab === 'autorizacoes' ? <AuthorizationsTab configure={configure} /> : null}
      {tab === 'correspondencias' ? <MappingsTab configure={configure} /> : null}
    </>
  );
}

async function ConnectionTab({ c, configure }: { c: PncpConnection; configure: boolean }) {
  const checks = await load(() => api<{ items: PncpHealthCheck[] }>('/v1/pncp/health-checks'));
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Situação"
          description="Treinamento até a equipe NexMind liberar produção, depois dos testes."
        />
        <dl className="grid gap-4 p-5 sm:grid-cols-4">
          <div>
            <dt className="text-xs text-fg-muted">Situação</dt>
            <dd>
              <Badge tone={CONNECTION_TONE[c.status]}>{PNCP_CONNECTION_STATUSES[c.status]}</Badge>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-fg-muted">Ambiente em uso</dt>
            <dd className="font-medium">{PNCP_ENVIRONMENT_LABELS[c.environment]}</dd>
          </div>
          <div>
            <dt className="text-xs text-fg-muted">Produção</dt>
            <dd>
              {c.productionEnabled
                ? `liberada em ${formatDateTime(c.productionEnabledAt!)}`
                : 'ainda não liberada'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-fg-muted">Último teste</dt>
            <dd>
              {c.lastCheckAt ? formatDateTime(c.lastCheckAt) : 'nunca'}
              {c.lastCheckStatus ? ` · ${PNCP_CHECK_RESULTS[c.lastCheckStatus]}` : ''}
            </dd>
          </div>
        </dl>
        {configure ? (
          <ActionForm
            action={updateConnection}
            submitLabel="Salvar configuração"
            className="space-y-4 border-t border-line p-5"
          >
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Ambiente" htmlFor="environment">
                <select
                  id="environment"
                  name="environment"
                  defaultValue={c.environment}
                  className={inputClass}
                >
                  <option value="treinamento">Treinamento</option>
                  <option value="producao" disabled={!c.productionEnabled}>
                    Produção{c.productionEnabled ? '' : ' (aguarda liberação)'}
                  </option>
                </select>
              </Field>
              <Field label="Integração" htmlFor="active">
                <select
                  id="active"
                  name="active"
                  defaultValue={String(c.configured ? c.active : true)}
                  className={inputClass}
                >
                  <option value="true">Ativa</option>
                  <option value="false">Desativada</option>
                </select>
              </Field>
              <Field label="Em produção, quem prepara não autoriza" htmlFor="segregateProduction">
                <select
                  id="segregateProduction"
                  name="segregateProduction"
                  defaultValue={String(c.segregateProduction)}
                  className={inputClass}
                >
                  <option value="true">Sim (recomendado)</option>
                  <option value="false">Não</option>
                </select>
              </Field>
            </div>
            <Field label="Observações" htmlFor="notes">
              <textarea
                id="notes"
                name="notes"
                defaultValue={c.notes ?? ''}
                rows={2}
                className={inputClass}
              />
            </Field>
          </ActionForm>
        ) : null}
      </Card>

      <Card>
        <CardHeader
          title="Teste de conexão"
          description="Três níveis: a API do PNCP respondeu, o login da plataforma funcionou e os CNPJs autorizados estão entre os entes do usuário da plataforma. Só o terceiro libera publicar."
        />
        {configure ? (
          <ActionForm
            action={requestHealthCheck}
            submitLabel="Testar conexão agora"
            className="border-b border-line p-5"
          />
        ) : null}
        {checks.error ? (
          <Problem error={checks.error} />
        ) : checks.data.items.length === 0 ? (
          <EmptyState title="Nenhum teste feito" />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <thead>
                <tr>
                  <Th>Quando</Th>
                  <Th>Ambiente</Th>
                  <Th>API</Th>
                  <Th>Login</Th>
                  <Th>Entes</Th>
                  <Th>Resultado</Th>
                </tr>
              </thead>
              <tbody>
                {checks.data.items.map((h) => (
                  <tr key={h.id}>
                    <Td>{formatDateTime(h.createdAt)}</Td>
                    <Td>{PNCP_ENVIRONMENT_LABELS[h.environment]}</Td>
                    <Td>{yesNo(h.apiOk)}</Td>
                    <Td>{yesNo(h.loginOk)}</Td>
                    <Td>{yesNo(h.authorizedOk)}</Td>
                    <Td className="max-w-md">
                      {h.status === 'pendente' ? (
                        <Badge tone="info">Em andamento</Badge>
                      ) : h.result ? (
                        <Badge tone={CHECK_TONE[h.result]}>{PNCP_CHECK_RESULTS[h.result]}</Badge>
                      ) : null}
                      {h.message ? <p className="mt-1 text-xs text-fg-muted">{h.message}</p> : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Card>
    </div>
  );
}

async function AuthorizationsTab({ configure }: { configure: boolean }) {
  const [auths, orgs] = await Promise.all([
    load(() => api<{ items: PncpAuthorization[] }>('/v1/pncp/authorizations?includeRevoked=true')),
    load(() => api<{ items: Organization[] }>('/v1/organizations')),
  ]);
  if (auths.error) return <Problem error={auths.error} />;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Entidades autorizadas"
          description="O PNCP confia na plataforma que publica. Cada entidade (CNPJ) precisa autorizar a NexMind a publicar em seu nome, por cláusula do contrato ou termo próprio."
        />
        {auths.data.items.length === 0 ? (
          <EmptyState title="Nenhuma autorização registrada" />
        ) : (
          <ul className="divide-y divide-line">
            {auths.data.items.map((a) => (
              <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div>
                  <p className="font-medium">
                    {a.organizationName} · {formatCnpj(a.cnpj)}
                  </p>
                  <p className="text-sm text-fg-muted">
                    {PNCP_AUTHORIZATION_BASIS_LABELS[a.basis]}: {a.basisDescription} · por{' '}
                    {a.responsibleName} em {a.authorizedOn.split('-').reverse().join('/')}
                  </p>
                  <p className="text-xs text-fg-muted">
                    Confirmado no PNCP: treinamento{' '}
                    {a.verifiedTreinamentoAt ? formatDateTime(a.verifiedTreinamentoAt) : 'não'} ·
                    produção {a.verifiedProducaoAt ? formatDateTime(a.verifiedProducaoAt) : 'não'}
                  </p>
                  {a.revokedAt ? (
                    <p className="text-xs text-critical-fg">
                      Revogada em {formatDateTime(a.revokedAt)}: {a.revokedReason}
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={a.revokedAt ? 'neutral' : 'ok'}>
                    {a.revokedAt ? 'Revogada' : 'Ativa'}
                  </Badge>
                  {configure && !a.revokedAt ? (
                    <ReasonAction
                      action={revokeAuthorization}
                      fields={{ id: a.id }}
                      label="Revogar"
                      title="Revogar a autorização"
                      description="Sem autorização ativa, nada desta entidade é publicado."
                      confirmLabel="Revogar"
                    />
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {configure ? (
        <Card>
          <CardHeader title="Registrar autorização" />
          <ActionForm
            action={createAuthorization}
            submitLabel="Registrar"
            className="space-y-4 p-5"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Entidade" htmlFor="organizationId">
                <select id="organizationId" name="organizationId" className={inputClass}>
                  {(orgs.data?.items ?? []).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} · {formatCnpj(o.cnpj)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Base" htmlFor="basis">
                <select id="basis" name="basis" className={inputClass}>
                  {Object.entries(PNCP_AUTHORIZATION_BASIS_LABELS).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Instrumento (número, cláusula, data)" htmlFor="basisDescription">
                <input id="basisDescription" name="basisDescription" className={inputClass} />
              </Field>
              <Field label="Quem autorizou" htmlFor="responsibleName">
                <input id="responsibleName" name="responsibleName" className={inputClass} />
              </Field>
              <Field label="Data da autorização" htmlFor="authorizedOn">
                <input id="authorizedOn" name="authorizedOn" type="date" className={inputClass} />
              </Field>
            </div>
          </ActionForm>
        </Card>
      ) : null}
    </div>
  );
}

async function MappingsTab({ configure }: { configure: boolean }) {
  const [mappings, domains] = await Promise.all([
    load(() => api<PncpMappings>('/v1/pncp/mappings')),
    load(() => api<{ items: PncpDomainValue[] }>('/v1/pncp/domains')),
  ]);
  if (mappings.error) return <Problem error={mappings.error} />;
  const values = (domains.data?.items ?? []).filter((d) => d.active);
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Correspondências com as tabelas do PNCP"
          description={`Sem correspondência, a publicação fica com pendência: a plataforma não adivinha código. ${mappings.data.missing} sem correspondência no ambiente de ${PNCP_ENVIRONMENT_LABELS[mappings.data.environment].toLowerCase()}.`}
        />
        {configure ? (
          <ActionForm
            action={refreshDomains}
            submitLabel="Atualizar tabelas do PNCP"
            variant="secondary"
            className="border-b border-line p-5"
          />
        ) : null}
        {(Object.keys(PNCP_MAPPED_DOMAINS) as (keyof typeof PNCP_MAPPED_DOMAINS)[]).map(
          (domain) => {
            const rows = mappings.data.items.filter((i) => i.domain === domain);
            const options = values.filter((v) => v.domain === domain);
            return (
              <section key={domain} className="border-b border-line p-5">
                <h3 className="mb-2 font-semibold">{PNCP_MAPPED_DOMAINS[domain].label}</h3>
                {options.length === 0 ? (
                  <p className="mb-2 text-sm text-warn-fg">
                    A tabela “{PNCP_DOMAIN_LABELS[domain]}” ainda não foi baixada do PNCP neste
                    ambiente.
                  </p>
                ) : null}
                <ul className="divide-y divide-line">
                  {rows.map((r) => (
                    <li
                      key={r.localValue}
                      className="flex flex-wrap items-center justify-between gap-3 py-2"
                    >
                      <span className="text-sm">
                        {r.localLabel}{' '}
                        <Badge tone={r.valid ? 'ok' : 'warn'}>
                          {r.valid ? `${r.pncpCode} · ${r.pncpName}` : 'Sem correspondência'}
                        </Badge>
                      </span>
                      {configure && options.length ? (
                        <ActionForm
                          action={saveMapping}
                          hidden={{ domain, localValue: r.localValue }}
                          submitLabel="Salvar"
                          variant="secondary"
                          className="flex items-center gap-2"
                        >
                          <label className="sr-only" htmlFor={`m-${domain}-${r.localValue}`}>
                            Código do PNCP para {r.localLabel}
                          </label>
                          <select
                            id={`m-${domain}-${r.localValue}`}
                            name="pncpCode"
                            defaultValue={r.pncpCode ?? ''}
                            className={inputClass}
                          >
                            <option value="">Sem correspondência</option>
                            {options.map((o) => (
                              <option key={o.code} value={o.code}>
                                {o.code} · {o.name}
                              </option>
                            ))}
                          </select>
                        </ActionForm>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            );
          },
        )}
      </Card>
    </div>
  );
}
