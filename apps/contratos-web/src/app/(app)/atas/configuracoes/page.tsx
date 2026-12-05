import {
  AGENCY_SPHERES,
  type ExternalAgency,
  PR_REQUEST_TRACKS,
  PR_WORKFLOW_STEPS,
  type PrRule,
  type PrWorkflowTemplate,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { toggleAgency, toggleRule } from './actions';
import { AgencyDialog, RuleDialog, WorkflowDialog } from './dialogs';

export const metadata = { title: 'Configurações das atas · NexContratos' };

const OK: Record<string, string> = {
  orgao: 'Órgão externo cadastrado.',
  'orgao-situacao': 'Situação do órgão externo alterada.',
  regra: 'Regra cadastrada.',
  'regra-situacao': 'Situação da regra alterada.',
  fluxo: 'Fluxo alterado.',
};

export default async function RegistrationSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string }>;
}) {
  const { ok } = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:price_registration:read')) return <Denied />;
  const canAgencies = can(me, 'contracts:price_registration:create');
  const canRules = can(me, 'contracts:price_registration:configure');
  const [agencies, rules, workflows] = await Promise.all([
    load(() => api<{ items: ExternalAgency[] }>('/v1/external-agencies')),
    load(() => api<{ items: PrRule[] }>('/v1/price-registration-rules')),
    load(() => api<{ items: PrWorkflowTemplate[] }>('/v1/price-registration-workflows')),
  ]);

  return (
    <>
      <Breadcrumb
        items={[{ label: 'Atas de registro de preços', href: '/atas' }, { label: 'Configurações' }]}
      />
      <PageHeader
        title="Configurações das atas"
        description="Órgãos externos, regras de adesão por regulamento e fluxos dos procedimentos."
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />

      <div className="space-y-6">
        <Card>
          <CardHeader
            title="Órgãos externos"
            description="Gerenciadores de atas de outros entes e órgãos que aderem às atas do órgão."
            {...(canAgencies ? { action: <AgencyDialog /> } : {})}
          />
          {agencies.error ? (
            <Problem error={agencies.error} />
          ) : agencies.data.items.length === 0 ? (
            <EmptyState title="Nenhum órgão externo cadastrado" />
          ) : (
            <Table data-testid="external-agencies">
              <caption className="sr-only">Órgãos externos</caption>
              <thead>
                <tr>
                  <Th>Órgão</Th>
                  <Th>CNPJ</Th>
                  <Th>Esfera</Th>
                  <Th>Situação</Th>
                  {canAgencies ? <Th className="sr-only">Ações</Th> : null}
                </tr>
              </thead>
              <tbody>
                {agencies.data.items.map((a) => (
                  <tr key={a.id}>
                    <Td>
                      <p className="font-medium text-fg">{a.name}</p>
                      <p className="text-xs text-fg-subtle">
                        {[a.city, a.unitCode && `UASG ${a.unitCode}`].filter(Boolean).join(' · ')}
                      </p>
                    </Td>
                    <Td className="tabular-nums">{a.cnpj}</Td>
                    <Td>
                      {AGENCY_SPHERES[a.sphere]}
                      {a.uf ? ` · ${a.uf}` : ''}
                    </Td>
                    <Td>
                      <Badge tone={a.active ? 'ok' : 'neutral'}>
                        {a.active ? 'Ativo' : 'Inativo'}
                      </Badge>
                    </Td>
                    {canAgencies ? (
                      <Td>
                        <ReasonAction
                          action={toggleAgency}
                          fields={{ id: a.id, active: String(!a.active) }}
                          label={a.active ? 'Inativar' : 'Reativar'}
                          title={`${a.active ? 'Inativar' : 'Reativar'} ${a.name}`}
                          description="Órgão inativo não aparece nos cadastros novos; as atas existentes não mudam."
                          confirmLabel={a.active ? 'Inativar' : 'Reativar'}
                          variant="ghost"
                          needsReason={false}
                        />
                      </Td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Regras de adesão"
            description="Limites por órgão e total, prazo para contratar e condições, conforme o regulamento."
            {...(canRules ? { action: <RuleDialog /> } : {})}
          />
          {rules.error ? (
            <Problem error={rules.error} />
          ) : (
            <Table data-testid="pr-rules">
              <caption className="sr-only">Regras das atas</caption>
              <thead>
                <tr>
                  <Th>Regra</Th>
                  <Th>Vigência</Th>
                  <Th>Limite por órgão</Th>
                  <Th>Limite total</Th>
                  <Th>Prazo para contratar</Th>
                  <Th>Situação</Th>
                  {canRules ? <Th className="sr-only">Ações</Th> : null}
                </tr>
              </thead>
              <tbody>
                {rules.data.items.map((r) => (
                  <tr key={r.id}>
                    <Td>
                      <p className="font-medium text-fg">{r.name}</p>
                      <p className="text-xs text-fg-subtle">
                        {r.code} · {r.legalBasis}
                        {r.isSystem ? ' · padrão do sistema' : ''}
                      </p>
                    </Td>
                    <Td className="tabular-nums">
                      {formatDay(r.validFrom)}
                      {r.validTo ? ` a ${formatDay(r.validTo)}` : ' em diante'}
                    </Td>
                    <Td>{r.perAgencyLimitPct ? `${Number(r.perAgencyLimitPct)}%` : '—'}</Td>
                    <Td>{r.totalLimitMultiple ? `${Number(r.totalLimitMultiple)}×` : '—'}</Td>
                    <Td>{r.accessionContractDays ? `${r.accessionContractDays} dias` : '—'}</Td>
                    <Td>
                      <Badge tone={r.active ? 'ok' : 'neutral'}>
                        {r.active ? 'Ativa' : 'Inativa'}
                      </Badge>
                    </Td>
                    {canRules ? (
                      <Td>
                        <ReasonAction
                          action={toggleRule}
                          fields={{ id: r.id, active: String(!r.active) }}
                          label={r.active ? 'Inativar' : 'Reativar'}
                          title={`${r.active ? 'Inativar' : 'Reativar'} a regra ${r.name}`}
                          description="A mudança vale para os pedidos novos e fica na auditoria."
                          confirmLabel={r.active ? 'Inativar' : 'Reativar'}
                          variant="ghost"
                        />
                      </Td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Fluxos dos procedimentos"
            description="Etapas e prazos de cada tipo de pedido."
          />
          {workflows.error ? (
            <Problem error={workflows.error} />
          ) : (
            <div
              className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3"
              data-testid="pr-workflows"
            >
              {workflows.data.items
                .filter((w) => w.active)
                .map((w) => (
                  <div key={w.id} className="rounded-lg border border-line p-4 text-sm">
                    <p className="font-medium text-fg">{PR_REQUEST_TRACKS[w.track]}</p>
                    <p className="text-xs text-fg-subtle">{w.name}</p>
                    {canRules ? <WorkflowDialog workflow={w} /> : null}
                    <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-fg-muted">
                      {w.steps.map((s) => (
                        <li key={s.position}>
                          {PR_WORKFLOW_STEPS[s.stepCode]}
                          {s.dueDays ? ` · ${s.dueDays} dias` : ''}
                          {s.required ? '' : ' (opcional)'}
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
