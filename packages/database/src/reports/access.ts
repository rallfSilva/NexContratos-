import {
  type BuilderDataset,
  type BuilderDefinition,
  type BuilderResult,
  builderSection,
  datasetFor,
  runBuilder,
} from './builder.js';
import type { ReportQuery, ReportSection } from './finance.js';
import {
  GENERAL_REPORT_KINDS,
  GENERAL_REPORT_REQUIREMENTS,
  type GeneralReportKind,
  type GeneralReportRequest,
  buildGeneralReport,
  canReadArea,
} from './general.js';
import { type ReportScope, computeReportScope } from './scope.js';

/**
 * Conferência de acesso e execução de um modelo de relatório com o alcance de uma pessoa (fase
 * 10, §11.4 e §11.5). A mesma rotina serve à API (construtor e modelos) e ao worker
 * (agendamentos, com o alcance de cada destinatário na hora da execução).
 */

export const REPORT_READ = 'contracts:report:read';

export class ReportAccessError extends Error {
  constructor(
    public readonly reason: 'module' | 'permission' | 'contract',
    public readonly detail: string,
    message: string,
  ) {
    super(message);
  }
}

async function moduleEnabled(q: ReportQuery, code: string): Promise<boolean> {
  const rows = await q<{ ok: boolean }>('select core.module_enabled($1) as ok', [code]);
  return rows[0]?.ok === true;
}

async function requireArea(q: ReportQuery, perms: Set<string>, module: string, permission: string) {
  if (!perms.has(REPORT_READ)) {
    throw new ReportAccessError('permission', REPORT_READ, 'sem acesso à central de relatórios');
  }
  if (!(await moduleEnabled(q, module))) {
    throw new ReportAccessError('module', module, 'módulo desativado no órgão');
  }
  if (!canReadArea(permission, perms)) {
    throw new ReportAccessError('permission', permission, 'sem permissão de leitura da área');
  }
}

const areasOf = (ds: BuilderDataset) => ({
  contracts: ds.area !== 'none',
  documents: ds.area === 'documents',
  instances: ds.area === 'instances',
});

/** Confere módulo e permissão do conjunto e calcula o alcance de quem lê. */
export async function builderAccess(
  q: ReportQuery,
  membershipId: string,
  def: Pick<BuilderDefinition, 'dataset'>,
  permissions?: Set<string>,
): Promise<{ dataset: BuilderDataset; scope: ReportScope }> {
  const dataset = datasetFor(def.dataset);
  const scope = await computeReportScope(q, membershipId, areasOf(dataset));
  await requireArea(q, permissions ?? scope.permissions, dataset.module, dataset.permission);
  return { dataset, scope };
}

export type TemplateDefinition =
  | { kind: 'construtor'; definition: BuilderDefinition }
  | {
      kind: 'central';
      definition: Omit<GeneralReportRequest, 'contractIds' | 'documentIds' | 'instanceIds'>;
    };

export interface TemplateRun {
  title: string;
  facts: [string, string][];
  sections: ReportSection[];
  organizationId: string | null;
  rows: number;
}

/** Confere o relatório da central para a pessoa e calcula o alcance que ele usa. */
export async function centerAccess(
  q: ReportQuery,
  membershipId: string,
  definition: { kind: string; contractId?: string | null },
): Promise<{ kind: GeneralReportKind; scope: ReportScope }> {
  const kind = definition.kind as GeneralReportKind;
  if (!(kind in GENERAL_REPORT_KINDS)) {
    throw new ReportAccessError('permission', kind, 'relatório inexistente');
  }
  const req = GENERAL_REPORT_REQUIREMENTS[kind];
  const group = kind.split('_')[0];
  const scope = await computeReportScope(q, membershipId, {
    contracts: true,
    documents: group === 'documentos',
    instances: group === 'tarefas',
  });
  await requireArea(q, scope.permissions, req.module, req.permission);
  const contractId = definition.contractId ?? null;
  if (contractId && scope.contractIds && !scope.contractIds.includes(contractId)) {
    throw new ReportAccessError('contract', contractId, 'contrato fora do alcance');
  }
  return { kind, scope };
}

/**
 * Roda um modelo (construtor ou relatório da central) com o alcance de `membershipId`. Recusa
 * com `ReportAccessError` quando a pessoa não pode mais ler a área.
 */
export async function runTemplate(
  q: ReportQuery,
  membershipId: string,
  name: string,
  t: TemplateDefinition,
): Promise<TemplateRun> {
  if (t.kind === 'construtor') {
    const { dataset, scope } = await builderAccess(q, membershipId, t.definition);
    const result: BuilderResult = await runBuilder(q, t.definition, scope);
    const facts: [string, string][] = [['Conjunto de dados', dataset.title]];
    const period = t.definition.period;
    if (period?.start || period?.end) {
      facts.push(['Período', `${period.start ?? 'início'} a ${period.end ?? 'hoje'}`]);
    }
    facts.push(['Registros', String(result.rows.length)]);
    return {
      title: name,
      facts,
      sections: [builderSection(dataset.title, result)],
      organizationId: null,
      rows: result.rows.length,
    };
  }
  const { kind, scope } = await centerAccess(q, membershipId, t.definition);
  const data = await buildGeneralReport(q, {
    ...t.definition,
    kind,
    contractIds: scope.contractIds,
    documentIds: scope.documentIds,
    instanceIds: scope.instanceIds,
  });
  return {
    title: name,
    facts: data.facts,
    sections: data.sections,
    organizationId: data.organizationId,
    rows: data.sections.reduce((n, s) => n + s.rows.length, 0),
  };
}
