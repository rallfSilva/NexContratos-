import type { FinanceReportData, ReportColumn, ReportQuery, ReportSection } from './finance.js';

/**
 * Relatórios das atas de registro de preços (fase 08, entrega 5). A mesma montagem serve ao PDF
 * (worker) e à planilha XLSX (API); valores em texto decimal. Roda dentro da transação do órgão
 * (RLS forçada); as atas visíveis a quem pediu chegam prontas em `registrationIds`.
 */

export const PR_REPORT_KINDS = {
  atas_relacao: 'Relação de atas de registro de preços',
  atas_itens_saldos: 'Itens e saldos das atas',
  atas_consumo: 'Consumo por item e órgão',
  atas_adesoes: 'Adesões às atas',
  atas_procedimentos: 'Remanejamentos, revisões de preço e cancelamentos',
  atas_contratacoes: 'Contratações decorrentes das atas',
} as const;
export type PrReportKind = keyof typeof PR_REPORT_KINDS;

export interface PrReportRequest {
  kind: PrReportKind;
  priceRegistrationId?: string | null;
  organizationId?: string | null;
  /** Situação da ata (vigente, encerrada…). */
  status?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  /** Atas visíveis a quem pediu; `null` quando vê todas as do órgão. */
  registrationIds?: string[] | null;
  /** Quem pediu pode ver valores (`contracts:price_registration:value_read`). */
  includeValues?: boolean;
}

export const PR_REPORT_NOTICE =
  'Registros do acompanhamento das atas no NexContratos, calculados pelos livros de quantidades ' +
  'e de preços. A ata assinada e publicada e os atos dos procedimentos são os documentos oficiais.';

const col = (label: string, kind: ReportColumn['kind'] = 'text'): ReportColumn => ({ label, kind });
const cells = (row: (string | number | null | undefined)[]) => row.map((v) => v ?? null);
const br = (d: string | null | undefined) => (d ? d.split('-').reverse().join('/') : '…');

const LABEL: Record<string, string> = {
  gerenciador: 'Gerenciador',
  participante: 'Participante',
  aderente: 'Aderente',
  nao_participante: 'Não participante',
  rascunho: 'Rascunho',
  vigente: 'Vigente',
  suspensa: 'Suspensa',
  encerrada: 'Encerrada',
  cancelada: 'Cancelada',
  adesao_recebida: 'Adesão recebida',
  adesao_solicitada: 'Adesão solicitada',
  remanejamento: 'Remanejamento',
  revisao_preco: 'Revisão de preço',
  cancelamento: 'Cancelamento do registro',
  em_instrucao: 'Em instrução',
  aguardando_gerenciador: 'Aguardando o gerenciador',
  aguardando_fornecedor: 'Aguardando o fornecedor',
  aguardando_decisao: 'Aguardando decisão',
  autorizada: 'Autorizada',
  recusada: 'Recusada',
  contratada: 'Contratada',
  expirada: 'Expirada',
  draft: 'Rascunho',
  active: 'Vigente',
  suspended: 'Suspenso',
  closed: 'Encerrado',
  terminated: 'Rescindido',
  cancelled: 'Cancelado',
};
const L = (v: string | null | undefined) => (v ? (LABEL[v] ?? v) : null);

/** Filtro comum sobre o alias `pr` (contracts.price_registrations), com parâmetros numerados. */
function ataFilter(r: PrReportRequest, params: unknown[]): string {
  const where = ['pr.deleted_at is null'];
  const add = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (r.priceRegistrationId) where.push(`pr.id = ${add(r.priceRegistrationId)}::uuid`);
  if (r.organizationId) where.push(`pr.organization_id = ${add(r.organizationId)}::uuid`);
  if (r.status) where.push(`pr.status = ${add(r.status)}`);
  if (r.registrationIds) where.push(`pr.id = any(${add(r.registrationIds)}::uuid[])`);
  return where.join(' and ');
}

function periodFilter(column: string, r: PrReportRequest, params: unknown[]): string {
  const where: string[] = [];
  if (r.periodStart) {
    params.push(r.periodStart);
    where.push(`${column} >= $${params.length}::date`);
  }
  if (r.periodEnd) {
    params.push(r.periodEnd);
    where.push(`${column} <= $${params.length}::date`);
  }
  return where.length ? ` and ${where.join(' and ')}` : '';
}

const ATA = `pr.number || '/' || pr.year`;
const PARTY = `coalesce(o.name, ea.name)`;
const PARTY_JOINS = `
  left join core.organizations o on o.tenant_id = p.tenant_id and o.id = p.organization_id
  left join contracts.external_agencies ea on ea.tenant_id = p.tenant_id and ea.id = p.external_agency_id`;

async function registrations(q: ReportQuery, r: PrReportRequest): Promise<ReportSection> {
  const params: unknown[] = [];
  const rows = await q<Record<string, string | number | null>>(
    `select ${ATA} as ata, pr.role, pr.object, pr.status, pr.starts_on::text as starts_on,
       pr.ends_on::text as ends_on,
       (select count(*) from contracts.price_registration_suppliers rs
        where rs.price_registration_id = pr.id)::int as suppliers,
       (select count(*) from contracts.price_registration_items i
        where i.price_registration_id = pr.id)::int as items,
       (select coalesce(sum(i.registered_quantity * i.unit_price), 0)
        from contracts.price_registration_items i
        where i.price_registration_id = pr.id)::numeric(18,2)::text as registered_value,
       (select coalesce(sum(ib.consumed * i.unit_price), 0)
        from contracts.price_registration_item_balances ib
        join contracts.price_registration_items i on i.id = ib.item_id
        where ib.price_registration_id = pr.id)::numeric(18,2)::text as consumed_value
     from contracts.price_registrations pr
     where ${ataFilter(r, params)}
     order by pr.year desc, pr.number`,
    params,
  );
  const columns = [
    col('Ata'),
    col('Papel do órgão'),
    col('Objeto'),
    col('Situação'),
    col('Início', 'date'),
    col('Fim', 'date'),
    col('Fornecedores', 'number'),
    col('Itens', 'number'),
    ...(r.includeValues ? [col('Valor registrado', 'money'), col('Valor consumido', 'money')] : []),
  ];
  return {
    title: 'Atas',
    columns,
    rows: rows.map((x) =>
      cells([
        x.ata,
        L(x.role as string),
        x.object,
        L(x.status as string),
        x.starts_on,
        x.ends_on,
        x.suppliers,
        x.items,
        ...(r.includeValues ? [x.registered_value, x.consumed_value] : []),
      ]),
    ),
    empty: 'Nenhuma ata com os filtros escolhidos.',
  };
}

async function itemBalances(q: ReportQuery, r: PrReportRequest): Promise<ReportSection> {
  const params: unknown[] = [];
  const rows = await q<Record<string, string | number | null>>(
    `select ${ATA} as ata, i.number, i.description, i.unit, s.name as supplier, i.status,
       ib.registered_quantity::text as registered, ib.distributed::text as distributed,
       ib.accession_used::text as accession, ib.reserved::text as reserved,
       ib.consumed::text as consumed, ib.cancelled::text as cancelled,
       ib.available::text as available,
       contracts.pr_item_price_on(i.tenant_id, i.id,
         (now() at time zone 'America/Sao_Paulo')::date)::text as price
     from contracts.price_registration_items i
     join contracts.price_registrations pr on pr.id = i.price_registration_id
     join contracts.price_registration_item_balances ib on ib.item_id = i.id
     join contracts.price_registration_suppliers rs on rs.id = i.registration_supplier_id
     join contracts.suppliers s on s.id = rs.supplier_id
     where ${ataFilter(r, params)}
     order by pr.year desc, pr.number, i.number`,
    params,
  );
  return {
    title: 'Itens e saldos',
    columns: [
      col('Ata'),
      col('Item', 'number'),
      col('Descrição'),
      col('Unidade'),
      col('Fornecedor'),
      col('Situação'),
      ...(r.includeValues ? [col('Preço vigente', 'money')] : []),
      col('Registrada', 'number'),
      col('Distribuída', 'number'),
      col('Usada por adesões', 'number'),
      col('Reservada', 'number'),
      col('Consumida', 'number'),
      col('Cancelada', 'number'),
      col('Disponível', 'number'),
    ],
    rows: rows.map((x) =>
      cells([
        x.ata,
        x.number,
        x.description,
        x.unit,
        x.supplier,
        x.status,
        ...(r.includeValues ? [x.price] : []),
        x.registered,
        x.distributed,
        x.accession,
        x.reserved,
        x.consumed,
        x.cancelled,
        x.available,
      ]),
    ),
    empty: 'Nenhum item com os filtros escolhidos.',
  };
}

async function consumption(q: ReportQuery, r: PrReportRequest): Promise<ReportSection> {
  const params: unknown[] = [];
  const rows = await q<Record<string, string | number | null>>(
    `select ${ATA} as ata, i.number, i.description, ${PARTY} as party, pb.party_kind,
       pb.distributed::text as distributed, pb.reserved::text as reserved,
       pb.consumed::text as consumed, pb.available::text as available,
       (pb.consumed * i.unit_price)::numeric(18,2)::text as consumed_value
     from contracts.price_registration_party_balances pb
     join contracts.price_registrations pr on pr.id = pb.price_registration_id
     join contracts.price_registration_items i on i.id = pb.item_id
     join contracts.price_registration_parties p on p.id = pb.party_id
     ${PARTY_JOINS}
     where ${ataFilter(r, params)}
       and (pb.distributed <> 0 or pb.reserved <> 0 or pb.consumed <> 0)
     order by pr.year desc, pr.number, i.number, pb.party_kind, party`,
    params,
  );
  return {
    title: 'Consumo por item e órgão',
    columns: [
      col('Ata'),
      col('Item', 'number'),
      col('Descrição'),
      col('Órgão'),
      col('Papel'),
      col('Distribuída', 'number'),
      col('Reservada', 'number'),
      col('Consumida', 'number'),
      col('Disponível', 'number'),
      ...(r.includeValues ? [col('Valor consumido', 'money')] : []),
    ],
    rows: rows.map((x) =>
      cells([
        x.ata,
        x.number,
        x.description,
        x.party,
        L(x.party_kind as string),
        x.distributed,
        x.reserved,
        x.consumed,
        x.available,
        ...(r.includeValues ? [x.consumed_value] : []),
      ]),
    ),
    empty: 'Nenhuma quantidade distribuída, reservada ou consumida.',
  };
}

async function procedures(
  q: ReportQuery,
  r: PrReportRequest,
  tracks: string[],
  title: string,
): Promise<ReportSection> {
  const params: unknown[] = [];
  const filter = ataFilter(r, params);
  params.push(tracks);
  const trackParam = `$${params.length}`;
  const period = periodFilter('req.requested_on', r, params);
  const accession = tracks.some((t) => t.startsWith('adesao'));
  const rows = await q<Record<string, string | number | null>>(
    `select ${ATA} as ata, req.track, req.number || '/' || req.year as code,
       coalesce(${PARTY}, s.name) as party, req.status, req.requested_on::text as requested_on,
       req.authorized_on::text as authorized_on, req.expires_on::text as expires_on,
       (select coalesce(sum(l.requested_quantity), 0) from contracts.price_registration_request_lines l
        where l.request_id = req.id)::text as requested,
       (select coalesce(sum(l.approved_quantity), 0) from contracts.price_registration_request_lines l
        where l.request_id = req.id)::text as approved,
       (select count(*) from contracts.price_registration_request_lines l
        where l.request_id = req.id)::int as lines,
       jsonb_array_length(req.impediments)::int as impediments
     from contracts.price_registration_requests req
     join contracts.price_registrations pr on pr.id = req.price_registration_id
     left join contracts.price_registration_parties p on p.id = req.party_id
     ${PARTY_JOINS}
     left join contracts.price_registration_suppliers rs on rs.id = req.registration_supplier_id
     left join contracts.suppliers s on s.id = rs.supplier_id
     where ${filter} and req.track = any(${trackParam}::text[])${period}
     order by req.requested_on desc, code`,
    params,
  );
  const columns = [
    col('Ata'),
    col('Procedimento'),
    col('Número'),
    col(accession ? 'Órgão aderente' : 'Órgão ou fornecedor'),
    col('Situação'),
    col('Pedido em', 'date'),
    col('Autorizado em', 'date'),
    ...(accession
      ? [
          col('Prazo para contratar', 'date'),
          col('Quantidade pedida', 'number'),
          col('Quantidade autorizada', 'number'),
          col('Impedimentos', 'number'),
        ]
      : [col('Itens', 'number')]),
  ];
  return {
    title,
    columns,
    rows: rows.map((x) =>
      cells([
        x.ata,
        L(x.track as string),
        x.code,
        x.party,
        L(x.status as string),
        x.requested_on,
        x.authorized_on,
        ...(accession ? [x.expires_on, x.requested, x.approved, x.impediments] : [x.lines]),
      ]),
    ),
    empty: 'Nenhum procedimento com os filtros escolhidos.',
  };
}

async function contracts(q: ReportQuery, r: PrReportRequest): Promise<ReportSection> {
  const params: unknown[] = [];
  const filter = ataFilter(r, params);
  const period = periodFilter('coalesce(c.signed_on, c.starts_on)', r, params);
  const rows = await q<Record<string, string | number | null>>(
    `select ${ATA} as ata, c.number, o.name as organization, s.name as supplier, c.status,
       coalesce(c.signed_on, c.starts_on)::text as signed_on,
       coalesce(c.signed_on, c.starts_on) > pr.ends_on as after_end,
       c.global_value::text as value, coalesce(fb.committed_amount, 0)::text as committed,
       coalesce(fb.liquidated_amount, 0)::text as liquidated, coalesce(fb.paid_amount, 0)::text as paid
     from contracts.contracts c
     join contracts.price_registrations pr on pr.id = c.price_registration_id
     join core.organizations o on o.id = c.organization_id
     join contracts.suppliers s on s.id = c.supplier_id
     left join contracts.contract_financial_balances fb on fb.contract_id = c.id
     where ${filter} and c.deleted_at is null${period}
     order by signed_on desc, c.number`,
    params,
  );
  return {
    title: 'Contratos decorrentes',
    columns: [
      col('Ata'),
      col('Contrato'),
      col('Entidade'),
      col('Fornecedor'),
      col('Situação'),
      col('Assinatura', 'date'),
      col('Dentro da vigência da ata'),
      ...(r.includeValues
        ? [
            col('Valor', 'money'),
            col('Empenhado', 'money'),
            col('Liquidado', 'money'),
            col('Pago', 'money'),
          ]
        : []),
    ],
    rows: rows.map((x) =>
      cells([
        x.ata,
        x.number,
        x.organization,
        x.supplier,
        L(x.status as string),
        x.signed_on,
        x.after_end ? 'Não' : 'Sim',
        ...(r.includeValues ? [x.value, x.committed, x.liquidated, x.paid] : []),
      ]),
    ),
    empty: 'Nenhum contrato decorrente com os filtros escolhidos.',
  };
}

export async function buildPriceRegistrationReport(
  q: ReportQuery,
  r: PrReportRequest,
): Promise<FinanceReportData> {
  const facts: [string, string][] = [];
  let organizationId = r.organizationId ?? null;
  if (r.priceRegistrationId) {
    const a = (
      await q<{ code: string; object: string; organization_id: string }>(
        `select number || '/' || year as code, object, organization_id
         from contracts.price_registrations where id = $1`,
        [r.priceRegistrationId],
      )
    )[0];
    if (a) {
      facts.push(['Ata', `${a.code} · ${a.object}`]);
      organizationId ??= a.organization_id;
    }
  }
  if (r.organizationId) {
    const o = (
      await q<{ name: string }>('select name from core.organizations where id = $1', [
        r.organizationId,
      ])
    )[0];
    if (o) facts.push(['Entidade', o.name]);
  }
  if (r.status) facts.push(['Situação da ata', L(r.status) ?? r.status]);
  if (r.periodStart || r.periodEnd) {
    facts.push(['Período', `${br(r.periodStart)} a ${br(r.periodEnd)}`]);
  }
  if (r.registrationIds) facts.push(['Alcance', 'Somente atas visíveis a quem pediu']);
  if (!r.includeValues) facts.push(['Valores', 'Omitidos: o perfil de quem pediu não lê valores']);

  let sections: ReportSection[];
  switch (r.kind) {
    case 'atas_relacao':
      sections = [await registrations(q, r)];
      break;
    case 'atas_itens_saldos':
      sections = [await itemBalances(q, r)];
      break;
    case 'atas_consumo':
      sections = [await consumption(q, r)];
      break;
    case 'atas_adesoes':
      sections = [
        await procedures(q, r, ['adesao_recebida', 'adesao_solicitada'], 'Pedidos de adesão'),
      ];
      break;
    case 'atas_procedimentos':
      sections = [
        await procedures(
          q,
          r,
          ['remanejamento', 'revisao_preco', 'cancelamento'],
          'Remanejamentos, revisões e cancelamentos',
        ),
      ];
      break;
    case 'atas_contratacoes':
      sections = [await contracts(q, r)];
      break;
  }
  if (!organizationId) {
    organizationId =
      (
        await q<{ id: string }>(
          'select id from core.organizations order by is_primary desc, created_at limit 1',
          [],
        )
      )[0]?.id ?? null;
  }
  return { facts, sections, organizationId };
}
