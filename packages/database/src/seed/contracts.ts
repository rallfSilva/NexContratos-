import { and, eq } from 'drizzle-orm';
import { uuidv7 } from '@nexmind/shared';
import type { Transaction } from '../client.js';
import * as s from '../schema/index.js';

/** Data relativa ao dia do seed (AAAA-MM-DD), para a vigência dos exemplos não envelhecer. */
function day(offset: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

export interface ContractSeedRefs {
  tenantId: string;
  cnpj: (base12: string) => string;
  orgIds: Map<string, string>;
  unitIds: Map<string, string>;
  membershipByEmail: Map<string, string>;
}

/**
 * Fornecedores e contratos FICTÍCIOS do órgão de exemplo do norte, só para desenvolvimento e
 * testes. Os nomes trazem a marca [FICTÍCIO] e os CNPJs usam a faixa 99 reservada ao seed.
 */
export async function seedNorteContracts(tx: Transaction, refs: ContractSeedRefs): Promise<void> {
  const { tenantId } = refs;
  const supplier = async (base: string, name: string, city: string) => {
    const id = uuidv7();
    await tx.insert(s.suppliers).values({
      id,
      tenantId,
      personType: 'pj',
      document: refs.cnpj(base),
      name,
      city,
      uf: 'RR',
      email: `contato@${base}.exemplo.invalid`,
    });
    return id;
  };
  const limpeza = await supplier(
    '990001000001',
    '[FICTÍCIO] Limpa Bem Serviços Ltda.',
    'Boa Vista',
  );
  const merenda = await supplier(
    '990001000002',
    '[FICTÍCIO] Sabor da Terra Alimentos Ltda.',
    'Boa Vista',
  );
  const obras = await supplier(
    '990001000003',
    '[FICTÍCIO] Construtora Norte Forte S.A.',
    'Mucajaí',
  );

  const categories = await tx
    .select({ id: s.contractCategories.id, code: s.contractCategories.code })
    .from(s.contractCategories);
  const categoryIds = new Map(categories.map((c) => [c.code, c.id]));

  const prefeitura = refs.orgIds.get('pm')!;
  const fundoSaude = refs.orgIds.get('fms')!;

  const contract = async (v: {
    number: string;
    organizationId: string;
    unitKey: string;
    supplierId: string;
    object: string;
    category: string;
    origin: string;
    modality: string | null;
    status: string;
    startsOn: string;
    endsOn: string;
    globalValue: string;
    items: [string, string, string, string][];
  }) => {
    const id = uuidv7();
    await tx.insert(s.contractRecords).values({
      id,
      tenantId,
      organizationId: v.organizationId,
      managingUnitId: refs.unitIds.get(v.unitKey) ?? null,
      supplierId: v.supplierId,
      number: v.number,
      processNumber: `PROC-${v.number}`,
      object: v.object,
      year: Number(v.number.slice(-4)),
      categoryId: categoryIds.get(v.category)!,
      procurementOrigin: v.origin,
      biddingModality: v.modality,
      legalRegime: 'lei_14133',
      legalBasis:
        v.origin === 'licitacao' ? 'Lei nº 14.133/2021, art. 28' : 'Lei nº 14.133/2021, art. 75',
      // Itens entram com o contrato em rascunho; ao sair do rascunho o banco abre os livros de
      // vigência e de itens (migração 0012), como faz a aprovação.
      status: 'draft',
      signedOn: v.status === 'draft' ? null : v.startsOn,
      startsOn: v.startsOn,
      endsOn: v.endsOn,
      globalValue: v.globalValue,
    });
    if (v.items.length > 0) {
      await tx.insert(s.contractItems).values(
        v.items.map(([description, unit, quantity, unitPrice], i) => ({
          tenantId,
          contractId: id,
          position: i + 1,
          description,
          unit,
          quantity,
          unitPrice,
        })),
      );
    }
    if (v.status !== 'draft') {
      await tx
        .update(s.contractRecords)
        .set({ status: v.status })
        .where(and(eq(s.contractRecords.tenantId, tenantId), eq(s.contractRecords.id, id)));
    }
    return id;
  };

  const limpezaId = await contract({
    number: '001/2026',
    organizationId: prefeitura,
    unitKey: 'semad',
    supplierId: limpeza,
    object: '[FICTÍCIO] Limpeza e conservação dos prédios da administração',
    category: 'servico_continuo',
    origin: 'licitacao',
    modality: 'pregao',
    status: 'active',
    startsOn: day(-300),
    endsOn: day(65),
    globalValue: '480000.00',
    items: [['Posto de limpeza, 44 h semanais', 'posto/mês', '96', '5000']],
  });
  const merendaId = await contract({
    number: '014/2026',
    organizationId: prefeitura,
    unitKey: 'semed',
    supplierId: merenda,
    object: '[FICTÍCIO] Fornecimento de gêneros para a alimentação escolar',
    category: 'fornecimento_bens',
    origin: 'licitacao',
    modality: 'pregao',
    status: 'active',
    startsOn: day(-120),
    endsOn: day(245),
    globalValue: '1210000.00',
    items: [
      ['Arroz tipo 1', 'kg', '50000', '6.5'],
      ['Feijão carioca', 'kg', '30000', '9.5'],
      ['Leite integral', 'litro', '120000', '5.0'],
    ],
  });
  await contract({
    number: '022/2026',
    organizationId: fundoSaude,
    unitKey: 'semsa',
    supplierId: obras,
    object: '[FICTÍCIO] Reforma da UBS Centro',
    category: 'obra',
    origin: 'licitacao',
    modality: 'concorrencia',
    status: 'draft',
    startsOn: day(30),
    endsOn: day(210),
    globalValue: '890000.00',
    items: [],
  });
  await contract({
    number: '031/2025',
    organizationId: prefeitura,
    unitKey: 'semad',
    supplierId: obras,
    object: '[FICTÍCIO] Manutenção predial do paço municipal',
    category: 'servico_engenharia',
    origin: 'dispensa',
    modality: null,
    status: 'closed',
    startsOn: day(-400),
    endsOn: day(-35),
    globalValue: '95000.00',
    items: [],
  });

  const designate = async (contractId: string, email: string, role: string) => {
    const membershipId = refs.membershipByEmail.get(email);
    if (!membershipId) return;
    await tx.insert(s.contractDesignations).values({
      tenantId,
      contractId,
      membershipId,
      role,
      actNumber: '[FICTÍCIO] Portaria 100/2026',
      startsOn: day(-120),
    });
  };
  await designate(merendaId, 'gestor.saude@norte.exemplo.invalid', 'manager');
  await designate(merendaId, 'fiscal.tecnico@norte.exemplo.invalid', 'technical_inspector');
  await designate(limpezaId, 'fiscal.adm@norte.exemplo.invalid', 'administrative_inspector');
}
