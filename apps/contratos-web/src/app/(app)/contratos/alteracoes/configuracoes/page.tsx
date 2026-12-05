import {
  type AdjustmentIndex,
  CHANGE_TEMPLATE_KINDS,
  CHANGE_TRACKS,
  type ChangeDocumentTemplate,
  type ChangeLimitRule,
  type ChangeType,
  INSTRUMENT_KINDS,
  LEGAL_REGIMES,
  LIMIT_SCOPES,
  WORKFLOW_STEPS,
  type WorkflowTemplate,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { createIndex, updateChangeType, updateLimitRule, updateWorkflowSteps } from './actions';
import { IndexCreateDialog } from './config-dialogs';
import { LimitEditDialog, TypeEditDialog, WorkflowEditDialog } from './settings-dialogs';

export const metadata = { title: 'Configurações das alterações · NexContratos' };

const TABS = {
  tipos: 'Tipos de alteração',
  fluxos: 'Fluxos',
  limites: 'Limites',
  modelos: 'Modelos de documento',
  indices: 'Índices de reajuste',
} as const;
type Tab = keyof typeof TABS;

const OK: Record<string, string> = {
  tipo: 'Tipo de alteração atualizado.',
  limite: 'Limite atualizado.',
  fluxo: 'Fluxo atualizado.',
};

const month = (iso: string | null) => (iso ? iso.slice(0, 7).split('-').reverse().join('/') : '—');

async function TypesTab({ configure }: { configure: boolean }) {
  const r = await load(() => api<{ items: ChangeType[] }>('/v1/contract-change-types'));
  if (r.error) return <Problem error={r.error} />;
  return (
    <Card>
      <CardHeader
        title="Tipos de alteração"
        description="Catálogo do sistema, com a trilha, o instrumento padrão e o fundamento sugerido."
      />
      <Table>
        <thead>
          <tr>
            <Th>Tipo</Th>
            <Th>Trilha</Th>
            <Th>Instrumento padrão</Th>
            <Th>Fundamento</Th>
            <Th>Situação</Th>
            {configure ? <Th className="sr-only">Ações</Th> : null}
          </tr>
        </thead>
        <tbody>
          {r.data.items.map((t) => (
            <tr key={t.id}>
              <Td>
                {t.name}
                <span className="block font-mono text-xs text-fg-muted">{t.code}</span>
              </Td>
              <Td>{CHANGE_TRACKS[t.track]}</Td>
              <Td>{INSTRUMENT_KINDS[t.defaultInstrument]}</Td>
              <Td className="text-xs">{t.legalBasis ?? '—'}</Td>
              <Td>
                <Badge tone={t.active ? 'ok' : 'neutral'}>{t.active ? 'Ativo' : 'Inativo'}</Badge>
              </Td>
              {configure ? (
                <Td className="text-right">
                  <TypeEditDialog action={updateChangeType} type={t} />
                </Td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

async function FlowsTab({ configure }: { configure: boolean }) {
  const [r, roles] = await Promise.all([
    load(() => api<{ items: WorkflowTemplate[] }>('/v1/change-workflows')),
    configure
      ? load(() => api<{ items: { code: string; name: string }[] }>('/v1/roles'))
      : Promise.resolve(null),
  ]);
  if (r.error) return <Problem error={r.error} />;
  const roleOptions = (roles?.data?.items ?? []).map((x) => ({ code: x.code, name: x.name }));
  const roleName = (code: string | null) =>
    code ? (roleOptions.find((x) => x.code === code)?.name ?? code) : null;
  return (
    <div className="grid gap-6 md:grid-cols-2">
      {r.data.items.map((w) => (
        <Card key={w.id}>
          <CardHeader
            title={`${CHANGE_TRACKS[w.track]}${w.isDefault ? '' : ` · ${w.name}`}`}
            description={w.isDefault ? 'Fluxo padrão da trilha' : w.name}
            action={
              configure ? (
                <WorkflowEditDialog
                  action={updateWorkflowSteps}
                  template={w}
                  roles={roleOptions}
                  title={CHANGE_TRACKS[w.track]}
                />
              ) : undefined
            }
          />
          <ol className="space-y-1 p-5 text-sm">
            {w.steps.map((s) => (
              <li key={s.position}>
                {s.position}. {WORKFLOW_STEPS[s.stepCode]}
                <span className="text-fg-muted">
                  {s.required ? '' : ' (opcional)'}
                  {roleName(s.roleCode) ? ` · ${roleName(s.roleCode)}` : ''}
                  {s.dueDays ? ` · prazo de ${s.dueDays} dias` : ''}
                </span>
              </li>
            ))}
          </ol>
        </Card>
      ))}
    </div>
  );
}

async function LimitsTab({ configure }: { configure: boolean }) {
  const r = await load(() => api<{ items: ChangeLimitRule[] }>('/v1/change-limit-rules'));
  if (r.error) return <Problem error={r.error} />;
  const regime = (code: string) => LEGAL_REGIMES[code as keyof typeof LEGAL_REGIMES] ?? code;
  return (
    <Card>
      <CardHeader
        title="Limites de acréscimo e supressão"
        description="Percentuais sobre o valor inicial atualizado do contrato, por regime jurídico (art. 125 da Lei 14.133/2021). Mudanças exigem motivo e ficam na auditoria."
      />
      <Table>
        <thead>
          <tr>
            <Th>Regime</Th>
            <Th>Base</Th>
            <Th className="text-right">Acréscimos</Th>
            <Th className="text-right">Supressões</Th>
            <Th>Fundamento</Th>
            {configure ? <Th className="sr-only">Ações</Th> : null}
          </tr>
        </thead>
        <tbody>
          {r.data.items.map((l) => (
            <tr key={l.id}>
              <Td>{regime(l.legalRegime)}</Td>
              <Td>{LIMIT_SCOPES[l.scope]}</Td>
              <Td className="text-right tabular-nums">
                {String(Number(l.additionsPct)).replace('.', ',')}%
              </Td>
              <Td className="text-right tabular-nums">
                {String(Number(l.suppressionsPct)).replace('.', ',')}%
              </Td>
              <Td className="text-xs">{l.legalBasis ?? '—'}</Td>
              {configure ? (
                <Td className="text-right">
                  <LimitEditDialog action={updateLimitRule} rule={l} />
                </Td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

async function TemplatesTab({ configure }: { configure: boolean }) {
  const r = await load(() =>
    api<{ items: ChangeDocumentTemplate[] }>('/v1/change-document-templates'),
  );
  if (r.error) return <Problem error={r.error} />;
  return (
    <Card>
      <CardHeader
        title="Modelos de documento"
        description="Base das minutas de termo aditivo, apostila, pareceres e decisões."
        action={
          configure ? (
            <Link
              href="/contratos/alteracoes/configuracoes/modelos/novo"
              className={buttonClass('primary')}
            >
              Novo modelo
            </Link>
          ) : undefined
        }
      />
      {r.data.items.length === 0 ? (
        <EmptyState title="Nenhum modelo" />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Modelo</Th>
              <Th>Documento</Th>
              <Th className="text-right">Versão</Th>
              <Th>Situação</Th>
            </tr>
          </thead>
          <tbody>
            {r.data.items.map((t) => (
              <tr key={t.id}>
                <Td>
                  <Link
                    href={`/contratos/alteracoes/configuracoes/modelos/${t.id}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {t.name}
                  </Link>
                  {t.description ? (
                    <span className="block text-xs text-fg-muted">{t.description}</span>
                  ) : null}
                </Td>
                <Td>{CHANGE_TEMPLATE_KINDS[t.kind]}</Td>
                <Td className="text-right tabular-nums">{t.version}</Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {t.isDefault ? <Badge tone="info">Padrão</Badge> : null}
                    <Badge tone={t.active ? 'ok' : 'neutral'}>
                      {t.active ? 'Ativo' : 'Inativo'}
                    </Badge>
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

async function IndicesTab({ configure }: { configure: boolean }) {
  const r = await load(() => api<{ items: AdjustmentIndex[] }>('/v1/adjustment-indices'));
  if (r.error) return <Problem error={r.error} />;
  return (
    <Card>
      <CardHeader
        title="Índices de reajuste"
        description="Cada valor mensal fica registrado com a fonte consultada. Correções não apagam o valor anterior."
        action={configure ? <IndexCreateDialog action={createIndex} /> : undefined}
      />
      <Table>
        <thead>
          <tr>
            <Th>Índice</Th>
            <Th>Fonte</Th>
            <Th>Valores</Th>
            <Th>Situação</Th>
          </tr>
        </thead>
        <tbody>
          {r.data.items.map((i) => (
            <tr key={i.id}>
              <Td>
                <Link
                  href={`/contratos/alteracoes/configuracoes/indices/${i.id}`}
                  className="font-medium text-primary hover:underline"
                >
                  {i.name}
                </Link>
                <span className="block font-mono text-xs text-fg-muted">{i.code}</span>
              </Td>
              <Td>{i.source}</Td>
              <Td>
                {i.valueCount
                  ? `${i.valueCount} meses (${month(i.firstMonth)} a ${month(i.lastMonth)})`
                  : 'Nenhum'}
              </Td>
              <Td>
                <Badge tone={i.active ? 'ok' : 'neutral'}>{i.active ? 'Ativo' : 'Inativo'}</Badge>
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

export default async function ChangeSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ aba?: string; ok?: string }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:change:read')) return <Denied />;
  const tab: Tab = p.aba && p.aba in TABS ? (p.aba as Tab) : 'tipos';
  const configure = can(me, 'contracts:change:configure');
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Alterações contratuais', href: '/contratos/alteracoes' },
          { label: 'Configurações' },
        ]}
      />
      <PageHeader
        title="Configurações das alterações"
        description="Tipos, fluxos, limites, modelos de documento e índices usados pela central."
      />
      <Flash message={p.ok ? (OK[p.ok] ?? null) : null} />
      <nav
        aria-label="Seções das configurações"
        className="mb-5 overflow-x-auto border-b border-line"
      >
        <ul className="flex gap-1">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <li key={t}>
              <Link
                href={`/contratos/alteracoes/configuracoes?aba=${t}`}
                aria-current={t === tab ? 'page' : undefined}
                className={`inline-block whitespace-nowrap border-b-2 px-3 py-2 text-sm ${
                  t === tab
                    ? 'border-primary font-medium text-heading'
                    : 'border-transparent text-fg-muted hover:text-fg'
                }`}
              >
                {TABS[t]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {tab === 'tipos' ? <TypesTab configure={configure} /> : null}
      {tab === 'fluxos' ? <FlowsTab configure={configure} /> : null}
      {tab === 'limites' ? <LimitsTab configure={configure} /> : null}
      {tab === 'modelos' ? <TemplatesTab configure={configure} /> : null}
      {tab === 'indices' ? <IndicesTab configure={configure} /> : null}
    </>
  );
}
