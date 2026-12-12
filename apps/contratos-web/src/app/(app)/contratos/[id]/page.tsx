import {
  type ContractDetail,
  CONTRACT_STATUS,
  type DesignableMember,
  type OrgUnit,
} from '@nexmind/contracts';
import { Badge, buttonClass, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { AiAnalysisPanel } from '@/components/ai-analysis-panel';
import { AskAiButton } from '@/components/ask-ai-button';
import { notFound } from 'next/navigation';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { CONTRACT_STATUS_TONE } from '@/lib/contracts-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { contractAction } from '../actions';
import { ChangesTab } from './changes-tab';
import { ObligationsTab } from './obligations-tab';
import { PortalTab } from './portal-tab';
import {
  DataTab,
  DesignationsTab,
  DocumentsTab,
  ItemsTab,
  SummaryTab,
  SupplierTab,
  TimelineTab,
  ValidityTab,
  ValuesTab,
} from './tabs';

export const metadata = { title: 'Contrato · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Rascunho registrado. Ele passa a vigente quando a autoridade competente aprovar.',
  salvo: 'Alterações salvas.',
  aprovado: 'Contrato aprovado e vigente.',
  suspenso: 'Contrato suspenso.',
  retomado: 'Execução retomada.',
  encerrado: 'Contrato encerrado.',
  cancelado: 'Situação atualizada.',
  designado: 'Designação registrada. O servidor foi avisado.',
  substituido: 'Substituição registrada. A designação anterior termina na véspera do início.',
  revogado: 'Designação revogada.',
  item: 'Item salvo.',
  item_removido: 'Item excluído do rascunho.',
  documento: 'Documento anexado.',
  versao: 'Nova versão anexada. A anterior continua no histórico.',
  documento_cancelado: 'Documento cancelado.',
  vigencia_corrigida: 'Correção da vigência registrada.',
  portal_convite:
    'Convite enviado por e-mail. Conceda o acesso ao contrato quando a conta aparecer.',
  portal_conta_existente:
    'Conta criada. A pessoa já tinha cadastro de acesso e entra com ele; conceda o acesso ao contrato.',
  portal_concedido: 'Acesso concedido. A pessoa já vê este contrato no portal.',
  portal_alterado: 'Acesso alterado.',
  portal_revogado: 'Acesso revogado. A pessoa deixou de ver este contrato.',
  portal_disponibilizado: 'Registro disponibilizado à contratada.',
  portal_desfeito: 'Registro retirado do portal.',
  obrigacao: 'Obrigação cadastrada. A contratada já a vê no portal.',
  obrigacao_editada: 'Obrigação atualizada.',
  obrigacao_situacao: 'Situação da obrigação atualizada.',
  obrigacao_decidida: 'Decisão sobre a obrigação registrada.',
  obrigacao_periodo: 'Próximo período aberto.',
  solicitacao: 'Solicitação enviada. A contratada vê no portal.',
  solicitacao_decidida: 'Análise da solicitação registrada.',
  documento_analisado: 'Análise do documento registrada. A contratada vê o resultado no portal.',
  nota_vinculada:
    'Nota vinculada ao envio da contratada. Ela vê no portal que a nota foi registrada.',
};

const TABS = {
  resumo: 'Resumo',
  dados: 'Dados gerais',
  fornecedor: 'Fornecedor',
  valores: 'Valores',
  vigencia: 'Vigência',
  itens: 'Itens',
  responsaveis: 'Responsáveis',
  documentos: 'Documentos',
  alteracoes: 'Alterações',
  obrigacoes: 'Obrigações',
  portal: 'Portal da contratada',
  historico: 'Linha do tempo',
} as const;
type Tab = keyof typeof TABS;

export default async function ContractPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    ok?: string;
    aba?: string;
    pagina?: string;
    todas?: string;
    em?: string;
  }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const me = await getMe();
  const changesTab =
    can(me, 'contracts:change:read') && me.modules.includes('contracts.amendments');
  const portalTab =
    can(me, 'contracts:portal:read') && me.modules.includes('contracts.supplier_portal');
  const obligationsTab =
    can(me, 'contracts:obligation:read') && me.modules.includes('contracts.inspection');
  const result = await load(() => api<ContractDetail>(`/v1/contracts/${encodeURIComponent(id)}`));
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const c = result.data;
  const visible = (Object.keys(TABS) as Tab[]).filter(
    (t) =>
      (t !== 'valores' || c.can.viewValues) &&
      (t !== 'documentos' || c.can.viewDocuments) &&
      (t !== 'alteracoes' || (changesTab && c.status !== 'draft')) &&
      (t !== 'portal' || (portalTab && c.status !== 'draft')) &&
      (t !== 'obrigacoes' || (obligationsTab && c.status !== 'draft')),
  );
  const tab: Tab = visible.includes(query.aba as Tab) ? (query.aba as Tab) : 'resumo';
  const fields = { id: c.id };

  let content;
  switch (tab) {
    case 'dados':
      content = <DataTab c={c} />;
      break;
    case 'fornecedor':
      content = <SupplierTab c={c} />;
      break;
    case 'valores':
      content = <ValuesTab c={c} />;
      break;
    case 'vigencia':
      content = <ValidityTab c={c} />;
      break;
    case 'itens':
      content = <ItemsTab c={c} />;
      break;
    case 'responsaveis': {
      const [members, units, docs] = c.can.designate
        ? await Promise.all([
            load(() => api<{ items: DesignableMember[] }>('/v1/designations/members')),
            load(() => api<{ items: OrgUnit[] }>('/v1/org-units?status=active')),
            c.can.viewDocuments
              ? load(() =>
                  api<{ items: { id: string; kind: string; title: string }[] }>(
                    `/v1/contracts/${c.id}/documents`,
                  ),
                )
              : Promise.resolve({ data: { items: [] } }),
          ])
        : [null, null, null];
      content = (
        <DesignationsTab
          c={c}
          members={members?.data?.items ?? []}
          units={(units?.data?.items ?? []).map((u) => ({ id: u.id, name: u.name }))}
          acts={(docs?.data?.items ?? [])
            .filter((d) => d.kind === 'portaria_designacao')
            .map((d) => ({ id: d.id, title: d.title }))}
        />
      );
      break;
    }
    case 'documentos':
      content = <DocumentsTab c={c} all={query.todas === '1'} />;
      break;
    case 'alteracoes':
      content = (
        <ChangesTab
          c={c}
          me={me}
          asOfDate={/^\d{4}-\d{2}-\d{2}$/.test(query.em ?? '') ? query.em : undefined}
        />
      );
      break;
    case 'obrigacoes':
      content = <ObligationsTab c={c} />;
      break;
    case 'portal':
      content = (
        <PortalTab
          c={c}
          canManage={can(me, 'contracts:portal:manage')}
          canShare={can(me, 'contracts:portal:share')}
          canReadSupplier={can(me, 'contracts:supplier:read')}
        />
      );
      break;
    case 'historico':
      content = (
        <TimelineTab c={c} page={Math.max(1, Number.parseInt(query.pagina ?? '1', 10) || 1)} />
      );
      break;
    default:
      content = (
        <div className="space-y-4">
          <SummaryTab c={c} />
          <AiAnalysisPanel me={me} entityType="contrato" entityId={c.id} />
        </div>
      );
  }

  const finance = can(me, 'contracts:finance:read') && me.modules.includes('contracts.finance');

  return (
    <>
      <PageHeader
        title={`Contrato ${c.number}`}
        description={c.object}
        action={
          <div className="flex flex-wrap gap-2">
            <AskAiButton me={me} contextType="contrato" contextId={c.id} />
            {finance && c.status !== 'draft' ? (
              <Link href={`/financeiro/saldos/${c.id}`} className={buttonClass('secondary')}>
                Financeiro
              </Link>
            ) : null}
            {can(me, 'contracts:price_registration:read') &&
            me.modules.includes('contracts.price_registration') ? (
              <Link href={`/contratos/${c.id}/ata`} className={buttonClass('secondary')}>
                Ata de registro de preços
              </Link>
            ) : null}
            {can(me, 'contracts:pncp:read') && me.modules.includes('contracts.pncp') ? (
              <Link href={`/contratos/${c.id}/pncp`} className={buttonClass('secondary')}>
                PNCP
              </Link>
            ) : null}
            {c.can.edit ? (
              <Link href={`/contratos/${c.id}/editar`} className={buttonClass('secondary')}>
                Editar
              </Link>
            ) : null}
            {c.can.approve ? (
              <ReasonAction
                action={contractAction}
                fields={{ ...fields, op: 'approve' }}
                label="Aprovar"
                title="Aprovar o contrato"
                description="O contrato passa a vigente. Quem registrou o rascunho não pode aprová-lo."
                confirmLabel="Aprovar contrato"
                variant="primary"
                needsReason={false}
              />
            ) : null}
            {c.can.changeStatus && c.status === 'active' ? (
              <ReasonAction
                action={contractAction}
                fields={{ ...fields, op: 'suspend' }}
                label="Suspender"
                title="Suspender a execução"
                description="Informe o motivo da suspensão."
                confirmLabel="Suspender"
              />
            ) : null}
            {c.can.changeStatus && c.status === 'suspended' ? (
              <ReasonAction
                action={contractAction}
                fields={{ ...fields, op: 'resume' }}
                label="Retomar"
                title="Retomar a execução"
                description="Informe o motivo da retomada."
                confirmLabel="Retomar"
              />
            ) : null}
            {c.can.changeStatus ? (
              <ReasonAction
                action={contractAction}
                fields={{ ...fields, op: 'close' }}
                label="Encerrar"
                title="Encerrar o contrato"
                description="Use ao fim da vigência ou com o objeto concluído."
                confirmLabel="Encerrar"
              />
            ) : null}
            {c.can.cancel ? (
              <ReasonAction
                action={contractAction}
                fields={{ ...fields, op: 'cancel' }}
                label={c.status === 'draft' ? 'Cancelar rascunho' : 'Rescindir'}
                title={c.status === 'draft' ? 'Cancelar o rascunho' : 'Rescindir o contrato'}
                description="Esta ação não pode ser desfeita."
                confirmLabel={c.status === 'draft' ? 'Cancelar rascunho' : 'Rescindir'}
                variant="danger"
              />
            ) : null}
          </div>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-fg-muted">
        <span data-testid="contract-status">
          <Badge tone={CONTRACT_STATUS_TONE[c.status]}>{CONTRACT_STATUS[c.status]}</Badge>
        </span>
        {c.isExpired ? <Badge tone="critical">Vigência encerrada</Badge> : null}
        <span>
          {c.supplier.name} · {c.organization.name}
        </span>
      </div>
      <Flash message={query.ok ? (OK[query.ok] ?? null) : null} />

      <nav aria-label="Seções do contrato" className="mb-5 overflow-x-auto border-b border-line">
        <ul className="flex gap-1">
          {visible.map((t) => (
            <li key={t}>
              <Link
                href={t === 'resumo' ? `/contratos/${c.id}` : `/contratos/${c.id}?aba=${t}`}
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

      {content}
    </>
  );
}
