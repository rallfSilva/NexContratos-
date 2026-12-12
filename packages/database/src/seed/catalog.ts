/**
 * Catálogos da plataforma: produtos, módulos, permissões e perfis padrão.
 * Fonte: docs/product/MODULES.md e docs/security/PERMISSIONS_MATRIX.md.
 */

export const PRODUCTS = [
  { code: 'contracts', name: 'NexContratos' },
  { code: 'planning', name: 'NexPlanGov' },
  { code: 'bidding', name: 'NexMind GovBid' },
  { code: 'warehouse', name: 'NexAlmox' },
] as const;

export const CONTRACT_MODULES = [
  { code: 'contracts.registry', name: 'Cadastros base e fornecedores', isPremium: false },
  { code: 'contracts.import', name: 'Importação de dados', isPremium: false },
  { code: 'contracts.core', name: 'Contratos e designações', isPremium: false },
  { code: 'contracts.price_registration', name: 'Atas de registro de preços', isPremium: false },
  { code: 'contracts.amendments', name: 'Aditivos, apostilamentos e garantias', isPremium: false },
  { code: 'contracts.alerts', name: 'Alertas e tarefas', isPremium: false },
  { code: 'contracts.documents', name: 'Documentos e assinaturas', isPremium: false },
  { code: 'contracts.workflows', name: 'Fluxos de trabalho', isPremium: false },
  { code: 'contracts.inspection', name: 'Fiscalização', isPremium: false },
  { code: 'contracts.inspection_mobile', name: 'Fiscalização mobile offline', isPremium: true },
  { code: 'contracts.finance', name: 'Financeiro', isPremium: false },
  { code: 'contracts.outsourcing', name: 'Terceirização e conta vinculada', isPremium: true },
  { code: 'contracts.supplier_portal', name: 'Portal do Fornecedor', isPremium: false },
  { code: 'contracts.risks', name: 'Gestão de riscos', isPremium: false },
  { code: 'contracts.pncp', name: 'Integração PNCP', isPremium: false },
  { code: 'contracts.transparency', name: 'Transparência', isPremium: true },
  { code: 'contracts.reports', name: 'Relatórios e indicadores', isPremium: false },
  { code: 'contracts.ai', name: 'NexMind AI', isPremium: true },
] as const;

export type ContractModuleCode = (typeof CONTRACT_MODULES)[number]['code'];

const ESSENTIAL: ContractModuleCode[] = [
  'contracts.registry',
  'contracts.import',
  'contracts.core',
  'contracts.price_registration',
  'contracts.amendments',
  'contracts.alerts',
  'contracts.reports',
];
const PROFESSIONAL: ContractModuleCode[] = [
  ...ESSENTIAL,
  'contracts.documents',
  'contracts.workflows',
  'contracts.inspection',
  'contracts.finance',
  'contracts.risks',
  'contracts.pncp',
  'contracts.supplier_portal',
  // Premium no plano fictício para o NexMind AI aparecer no ambiente de desenvolvimento.
  'contracts.ai',
];

/** Planos claramente fictícios, só para desenvolvimento (decisão F3 de 01/12/2026). */
export const DEV_PLANS = [
  {
    code: 'dev-essencial',
    name: '[FICTÍCIO] Essencial',
    description: 'Plano fictício de desenvolvimento. Não representa oferta comercial.',
    maxUsers: 25,
    maxStorageBytes: 10 * 1024 ** 3,
    modules: ESSENTIAL,
  },
  {
    code: 'dev-profissional',
    name: '[FICTÍCIO] Profissional',
    description: 'Plano fictício de desenvolvimento. Não representa oferta comercial.',
    maxUsers: 100,
    maxStorageBytes: 50 * 1024 ** 3,
    modules: PROFESSIONAL,
  },
  {
    code: 'dev-completo',
    name: '[FICTÍCIO] Completo',
    description: 'Plano fictício de desenvolvimento. Não representa oferta comercial.',
    maxUsers: null,
    maxStorageBytes: 200 * 1024 ** 3,
    modules: CONTRACT_MODULES.map((m) => m.code),
  },
] as const;

/** Permissões implementadas na fase 01 (PERMISSIONS_MATRIX.md, seção 3). */
/** Permissões do core (fases 01 e 03). O administrador institucional recebe todas. */
export const CORE_PERMISSIONS = [
  { code: 'core:user:read', description: 'Listar e ver usuários do órgão', requiresReason: false },
  { code: 'core:user:invite', description: 'Convidar usuário', requiresReason: false },
  { code: 'core:user:update', description: 'Editar dados de vínculo', requiresReason: false },
  { code: 'core:user:suspend', description: 'Suspender ou revogar vínculo', requiresReason: true },
  {
    code: 'core:org_unit:read',
    description: 'Consultar entidades e unidades',
    requiresReason: false,
  },
  {
    code: 'core:org_unit:create',
    description: 'Criar entidades e unidades',
    requiresReason: false,
  },
  {
    code: 'core:org_unit:update',
    description: 'Editar entidades e unidades',
    requiresReason: false,
  },
  { code: 'core:org_unit:archive', description: 'Arquivar unidade', requiresReason: true },
  { code: 'core:role:read', description: 'Ver perfis e permissões', requiresReason: false },
  { code: 'core:role:manage', description: 'Criar e editar perfis do órgão', requiresReason: true },
  { code: 'core:role:assign', description: 'Atribuir perfil a usuário', requiresReason: true },
  { code: 'core:settings:read', description: 'Ver configurações do órgão', requiresReason: false },
  {
    code: 'core:settings:update',
    description: 'Alterar configurações do órgão',
    requiresReason: true,
  },
  { code: 'core:audit:read', description: 'Consultar trilha de auditoria', requiresReason: false },
  {
    code: 'core:audit:verify',
    description: 'Verificar integridade da cadeia de hashes',
    requiresReason: false,
  },
  { code: 'core:access_log:read', description: 'Consultar logs de acesso', requiresReason: false },
  {
    code: 'core:support_access:approve',
    description: 'Aprovar, recusar e revogar o acesso de suporte da NexMind',
    requiresReason: false,
  },
  {
    code: 'core:holiday:manage',
    description: 'Cadastrar feriados, pontos facultativos e dias sem expediente do órgão',
    requiresReason: false,
  },
  {
    code: 'core:notification:read',
    description: 'Ver as próprias notificações',
    requiresReason: false,
  },
  {
    code: 'core:organization:manage',
    description: 'Cadastrar, editar e inativar entidades (CNPJ) do órgão',
    requiresReason: true,
  },
  {
    code: 'core:user:read_sensitive',
    description: 'Ver CPF completo dos usuários',
    requiresReason: false,
  },
] as const;

/** Permissões do módulo de contratos (fase 02B). `moduleCode` é o módulo do plano que as libera. */
export const CONTRACTS_PERMISSIONS = [
  {
    code: 'contracts:supplier:read',
    moduleCode: 'contracts.registry',
    description: 'Consultar fornecedores',
    requiresReason: false,
  },
  {
    code: 'contracts:supplier:create',
    moduleCode: 'contracts.registry',
    description: 'Cadastrar fornecedor',
    requiresReason: false,
  },
  {
    code: 'contracts:supplier:update',
    moduleCode: 'contracts.registry',
    description: 'Editar ou inativar fornecedor',
    requiresReason: false,
  },
  {
    code: 'contracts:contract:read',
    moduleCode: 'contracts.core',
    description: 'Consultar contratos do escopo do perfil',
    requiresReason: false,
  },
  {
    code: 'contracts:contract:read_assigned',
    moduleCode: 'contracts.core',
    description: 'Consultar só os contratos em que está designado',
    requiresReason: false,
  },
  {
    code: 'contracts:contract:create',
    moduleCode: 'contracts.core',
    description: 'Registrar contrato (rascunho)',
    requiresReason: false,
  },
  {
    code: 'contracts:contract:update',
    moduleCode: 'contracts.core',
    description: 'Editar contrato e mudar a situação (suspender, retomar, encerrar)',
    requiresReason: true,
  },
  {
    code: 'contracts:contract:approve',
    moduleCode: 'contracts.core',
    description: 'Aprovar o contrato e iniciar a vigência',
    requiresReason: false,
  },
  {
    code: 'contracts:contract:cancel',
    moduleCode: 'contracts.core',
    description: 'Cancelar rascunho ou rescindir contrato',
    requiresReason: true,
  },
  {
    code: 'contracts:designation:read',
    moduleCode: 'contracts.core',
    description: 'Consultar gestores e fiscais designados',
    requiresReason: false,
  },
  {
    code: 'contracts:designation:manage',
    moduleCode: 'contracts.core',
    description: 'Designar e revogar gestores e fiscais',
    requiresReason: true,
  },
  {
    code: 'contracts:supplier_document:manage',
    moduleCode: 'contracts.registry',
    description: 'Incluir, substituir e excluir documentos e certidões de fornecedor',
    requiresReason: false,
  },
  {
    code: 'contracts:supplier_bank:read',
    moduleCode: 'contracts.registry',
    description: 'Ver dados bancários completos de fornecedor',
    requiresReason: false,
  },
  {
    code: 'contracts:supplier_bank:manage',
    moduleCode: 'contracts.registry',
    description: 'Cadastrar e alterar dados bancários de fornecedor',
    requiresReason: true,
  },
  {
    code: 'contracts:contract:value_read',
    moduleCode: 'contracts.core',
    description: 'Consultar valores do contrato e dos itens',
    requiresReason: false,
  },
  {
    code: 'contracts:contract:export',
    moduleCode: 'contracts.core',
    description: 'Exportar a listagem de contratos',
    requiresReason: false,
  },
  {
    code: 'contracts:item:manage',
    moduleCode: 'contracts.core',
    description: 'Gerenciar itens do contrato',
    requiresReason: false,
  },
  {
    code: 'contracts:document:read',
    moduleCode: 'contracts.core',
    description: 'Consultar e baixar documentos do contrato',
    requiresReason: false,
  },
  {
    code: 'contracts:document:manage',
    moduleCode: 'contracts.core',
    description: 'Incluir, substituir e cancelar documentos do contrato',
    requiresReason: false,
  },
  {
    code: 'contracts:document:review',
    moduleCode: 'contracts.documents',
    description: 'Submeter documentos à análise e registrar parecer quando designado',
    requiresReason: false,
  },
  {
    code: 'contracts:document:restricted',
    moduleCode: 'contracts.documents',
    description: 'Ver documentos de acesso restrito do órgão',
    requiresReason: false,
  },
  {
    code: 'contracts:document:archive',
    moduleCode: 'contracts.documents',
    description: 'Arquivar e desarquivar documentos',
    requiresReason: true,
  },
  {
    code: 'contracts:document:retention',
    moduleCode: 'contracts.documents',
    description: 'Configurar categorias, temporalidade e listagens de eliminação',
    requiresReason: false,
  },
  {
    code: 'contracts:document:process',
    moduleCode: 'contracts.documents',
    description: 'Reprocessar a extração de texto e confirmar dados extraídos',
    requiresReason: false,
  },
  {
    code: 'contracts:report:read',
    moduleCode: 'contracts.core',
    description: 'Consultar a central de relatórios e emitir relatórios',
    requiresReason: false,
  },
  {
    code: 'contracts:report:build',
    moduleCode: 'contracts.core',
    description: 'Montar e compartilhar modelos no construtor de relatórios',
    requiresReason: false,
  },
  {
    code: 'contracts:report:schedule',
    moduleCode: 'contracts.core',
    description: 'Agendar relatórios para pessoas do órgão',
    requiresReason: false,
  },
  {
    code: 'contracts:pncp:read',
    moduleCode: 'contracts.pncp',
    description: 'Consultar a situação das publicações no PNCP e o histórico',
    requiresReason: false,
  },
  {
    code: 'contracts:pncp:configure',
    moduleCode: 'contracts.pncp',
    description: 'Configurar a integração com o PNCP, autorizações e correspondências',
    requiresReason: false,
  },
  {
    code: 'contracts:pncp:consult',
    moduleCode: 'contracts.pncp',
    description: 'Consultar o PNCP e vincular a contratação de origem',
    requiresReason: false,
  },
  {
    code: 'contracts:pncp:import',
    moduleCode: 'contracts.pncp',
    description: 'Importar contratos e atas já publicados no PNCP',
    requiresReason: false,
  },
  {
    code: 'contracts:pncp:prepare',
    moduleCode: 'contracts.pncp',
    description: 'Preparar publicações e pedir autorização',
    requiresReason: false,
  },
  {
    code: 'contracts:pncp:authorize',
    moduleCode: 'contracts.pncp',
    description: 'Autorizar envio, retificação e reprocessamento no PNCP',
    requiresReason: true,
  },
  {
    code: 'contracts:pncp:delete',
    moduleCode: 'contracts.pncp',
    description: 'Autorizar exclusão de registro no PNCP',
    requiresReason: true,
  },
  {
    code: 'contracts:attention:read',
    moduleCode: 'contracts.risks',
    description: 'Ver pontos de atenção, no alcance de cada pessoa',
    requiresReason: false,
  },
  {
    code: 'contracts:attention:manage',
    moduleCode: 'contracts.risks',
    description: 'Assumir, tratar, resolver e descartar ponto de atenção, com justificativa',
    requiresReason: true,
  },
  {
    code: 'contracts:portal:read',
    moduleCode: 'contracts.supplier_portal',
    description: 'Ver os acessos da contratada ao portal e a atividade deles',
    requiresReason: false,
  },
  {
    code: 'contracts:portal:manage',
    moduleCode: 'contracts.supplier_portal',
    description:
      'Convidar representantes da contratada e conceder, alterar, suspender e revogar acessos ao portal',
    requiresReason: true,
  },
  {
    code: 'contracts:portal:share',
    moduleCode: 'contracts.supplier_portal',
    description:
      'Disponibilizar à contratada, no portal, documentos, ocorrências, medições e alterações do contrato (e desfazer)',
    requiresReason: false,
  },
  {
    code: 'contracts:obligation:read',
    moduleCode: 'contracts.inspection',
    description: 'Ver as obrigações do contrato e o histórico de cumprimento',
    requiresReason: false,
  },
  {
    code: 'contracts:obligation:manage',
    moduleCode: 'contracts.inspection',
    description: 'Cadastrar e acompanhar obrigações do contrato',
    requiresReason: false,
  },
  {
    code: 'contracts:obligation:validate',
    moduleCode: 'contracts.inspection',
    description: 'Declarar obrigação cumprida, cumprida em parte ou não cumprida, com motivo',
    requiresReason: true,
  },
  {
    code: 'contracts:request:manage',
    moduleCode: 'contracts.supplier_portal',
    description: 'Fazer solicitações à contratada e analisar o que ela enviar',
    requiresReason: false,
  },
  {
    code: 'contracts:ai:use',
    moduleCode: 'contracts.ai',
    description: 'Usar o assistente e as consultas do NexMind AI, no alcance de cada pessoa',
    requiresReason: false,
  },
  {
    code: 'contracts:ai:analyze',
    moduleCode: 'contracts.ai',
    description: 'Pedir análise de contrato, comparação e extração com IA',
    requiresReason: false,
  },
  {
    code: 'contracts:ai:draft',
    moduleCode: 'contracts.ai',
    description: 'Gerar minutas com apoio de IA',
    requiresReason: false,
  },
  {
    code: 'contracts:ai:configure',
    moduleCode: 'contracts.ai',
    description: 'Configurar o NexMind AI no órgão: funcionalidades, limites, retenção e termo',
    requiresReason: false,
  },
  {
    code: 'contracts:workflow:read',
    moduleCode: 'contracts.workflows',
    description: 'Consultar modelos, processos e tarefas do fluxo genérico',
    requiresReason: false,
  },
  {
    code: 'contracts:workflow:design',
    moduleCode: 'contracts.workflows',
    description: 'Criar e publicar versões dos modelos de fluxo',
    requiresReason: false,
  },
  {
    code: 'contracts:workflow:start',
    moduleCode: 'contracts.workflows',
    description: 'Iniciar análise de documento ou processo avulso',
    requiresReason: false,
  },
  {
    code: 'contracts:workflow:assign',
    moduleCode: 'contracts.workflows',
    description: 'Distribuir, encaminhar, suspender, retomar e prorrogar tarefas',
    requiresReason: true,
  },
  {
    code: 'contracts:workflow:cancel',
    moduleCode: 'contracts.workflows',
    description: 'Cancelar processo do fluxo genérico',
    requiresReason: true,
  },
  {
    code: 'contracts:classification:manage',
    moduleCode: 'contracts.core',
    description: 'Configurar categorias e características contratuais',
    requiresReason: false,
  },
  // Fase 05: fiscalização (módulo contracts.inspection)
  {
    code: 'contracts:inspection:read',
    moduleCode: 'contracts.inspection',
    description:
      'Consultar a fiscalização (planos, inspeções, ocorrências, providências e medições)',
    requiresReason: false,
  },
  {
    code: 'contracts:inspection:plan_manage',
    moduleCode: 'contracts.inspection',
    description: 'Elaborar e alterar planos de fiscalização',
    requiresReason: false,
  },
  {
    code: 'contracts:inspection:plan_approve',
    moduleCode: 'contracts.inspection',
    description: 'Aprovar ou reprovar planos de fiscalização',
    requiresReason: false,
  },
  {
    code: 'contracts:inspection:checklist_manage',
    moduleCode: 'contracts.inspection',
    description: 'Criar, editar, duplicar e publicar modelos de checklist',
    requiresReason: false,
  },
  {
    code: 'contracts:inspection:perform',
    moduleCode: 'contracts.inspection',
    description: 'Agendar e realizar inspeções e responder checklists',
    requiresReason: false,
  },
  {
    code: 'contracts:inspection:evidence_manage',
    moduleCode: 'contracts.inspection',
    description: 'Anexar e cancelar evidências',
    requiresReason: false,
  },
  {
    code: 'contracts:occurrence:create',
    moduleCode: 'contracts.inspection',
    description: 'Registrar e tratar ocorrências',
    requiresReason: false,
  },
  {
    code: 'contracts:occurrence:close',
    moduleCode: 'contracts.inspection',
    description: 'Encerrar, cancelar e reabrir ocorrências',
    requiresReason: false,
  },
  {
    code: 'contracts:communication:draft',
    moduleCode: 'contracts.inspection',
    description: 'Elaborar comunicações e registrar envio e manifestação',
    requiresReason: false,
  },
  {
    code: 'contracts:communication:approve',
    moduleCode: 'contracts.inspection',
    description: 'Aprovar comunicações para envio',
    requiresReason: false,
  },
  {
    code: 'contracts:corrective_action:manage',
    moduleCode: 'contracts.inspection',
    description: 'Criar, atribuir, prorrogar e concluir providências',
    requiresReason: false,
  },
  {
    code: 'contracts:measurement:create',
    moduleCode: 'contracts.inspection',
    description: 'Registrar medição (preparatória)',
    requiresReason: false,
  },
  {
    code: 'contracts:measurement:attest',
    moduleCode: 'contracts.inspection',
    description: 'Atestar ou devolver medição',
    requiresReason: false,
  },
  {
    code: 'contracts:inspection_report:issue',
    moduleCode: 'contracts.inspection',
    description: 'Emitir relatórios de fiscalização',
    requiresReason: false,
  },
  {
    code: 'contracts:inspection_report:read',
    moduleCode: 'contracts.inspection',
    description: 'Consultar e baixar relatórios de fiscalização',
    requiresReason: false,
  },
  // Fase 06: acompanhamento financeiro (módulo contracts.finance)
  {
    code: 'contracts:finance:read',
    moduleCode: 'contracts.finance',
    description:
      'Consultar empenhos, notas, liquidações, pagamentos, glosas, saldos e as medições atestadas',
    requiresReason: false,
  },
  {
    code: 'contracts:commitment:create',
    moduleCode: 'contracts.finance',
    description: 'Cadastrar empenhos e alterar seus dados cadastrais',
    requiresReason: false,
  },
  {
    code: 'contracts:commitment:move',
    moduleCode: 'contracts.finance',
    description: 'Registrar reforços, anulações e estornos de empenho',
    requiresReason: true,
  },
  {
    code: 'contracts:invoice:create',
    moduleCode: 'contracts.finance',
    description: 'Cadastrar notas fiscais, conferir, registrar inconsistências e vincular medições',
    requiresReason: false,
  },
  {
    code: 'contracts:invoice:attest',
    moduleCode: 'contracts.finance',
    description: 'Atestar ou devolver nota fiscal (gestor ou fiscal designado)',
    requiresReason: false,
  },
  {
    code: 'contracts:settlement:create',
    moduleCode: 'contracts.finance',
    description: 'Registrar e estornar liquidações e suas retenções',
    requiresReason: false,
  },
  {
    code: 'contracts:payment:create',
    moduleCode: 'contracts.finance',
    description: 'Registrar e estornar pagamentos',
    requiresReason: false,
  },
  {
    code: 'contracts:payment:out_of_order',
    moduleCode: 'contracts.finance',
    description: 'Registrar pagamento fora da ordem cronológica, com justificativa',
    requiresReason: true,
  },
  {
    code: 'contracts:glosa:propose',
    moduleCode: 'contracts.finance',
    description: 'Propor glosa',
    requiresReason: false,
  },
  {
    code: 'contracts:glosa:decide',
    moduleCode: 'contracts.finance',
    description: 'Analisar, decidir e reverter glosas',
    requiresReason: true,
  },
  {
    code: 'contracts:finance:report',
    moduleCode: 'contracts.finance',
    description: 'Emitir relatórios financeiros',
    requiresReason: false,
  },
  {
    code: 'contracts:withholding_type:manage',
    moduleCode: 'contracts.finance',
    description: 'Configurar os tipos de retenção do órgão',
    requiresReason: false,
  },
  {
    code: 'contracts:change:read',
    moduleCode: 'contracts.amendments',
    description: 'Consultar alterações contratuais, instrumentos, vigências e memórias de cálculo',
    requiresReason: false,
  },
  {
    code: 'contracts:change:request',
    moduleCode: 'contracts.amendments',
    description: 'Registrar pedidos de alteração e suas alterações',
    requiresReason: false,
  },
  {
    code: 'contracts:amendment:manage',
    moduleCode: 'contracts.amendments',
    description: 'Instruir termos aditivos e prorrogações',
    requiresReason: false,
  },
  {
    code: 'contracts:apostille:manage',
    moduleCode: 'contracts.amendments',
    description: 'Instruir apostilamentos',
    requiresReason: false,
  },
  {
    code: 'contracts:price_adjustment:manage',
    moduleCode: 'contracts.amendments',
    description: 'Instruir reajustes e repactuações, índices e planilhas de custo',
    requiresReason: false,
  },
  {
    code: 'contracts:rebalancing:manage',
    moduleCode: 'contracts.amendments',
    description: 'Instruir pedidos de reequilíbrio econômico-financeiro',
    requiresReason: false,
  },
  {
    code: 'contracts:change:review',
    moduleCode: 'contracts.amendments',
    description: 'Registrar manifestações e despachos na tramitação',
    requiresReason: false,
  },
  {
    code: 'contracts:change:decide',
    moduleCode: 'contracts.amendments',
    description: 'Decidir pedidos de alteração (autoridade competente)',
    requiresReason: true,
  },
  {
    code: 'contracts:change:formalize',
    moduleCode: 'contracts.amendments',
    description: 'Formalizar instrumentos e atualizar os dados do contrato',
    requiresReason: true,
  },
  {
    code: 'contracts:change:limit_override',
    moduleCode: 'contracts.amendments',
    description: 'Registrar análise fundamentada de alteração acima do limite configurado',
    requiresReason: true,
  },
  {
    code: 'contracts:change:configure',
    moduleCode: 'contracts.amendments',
    description: 'Configurar tipos, limites, fluxos e índices das alterações',
    requiresReason: false,
  },
  {
    code: 'contracts:price_registration:read',
    moduleCode: 'contracts.price_registration',
    description: 'Consultar atas de registro de preços, itens, saldos e procedimentos',
    requiresReason: false,
  },
  {
    code: 'contracts:price_registration:value_read',
    moduleCode: 'contracts.price_registration',
    description: 'Ver valores registrados, contratados e financeiros das atas',
    requiresReason: false,
  },
  {
    code: 'contracts:price_registration:create',
    moduleCode: 'contracts.price_registration',
    description: 'Cadastrar atas de registro de preços e órgãos externos',
    requiresReason: false,
  },
  {
    code: 'contracts:price_registration:update',
    moduleCode: 'contracts.price_registration',
    description: 'Editar atas, vigência, situação e documentos',
    requiresReason: true,
  },
  {
    code: 'contracts:price_registration:manage_items',
    moduleCode: 'contracts.price_registration',
    description: 'Cadastrar itens, preços, fornecedores e cadastro de reserva da ata',
    requiresReason: false,
  },
  {
    code: 'contracts:price_registration:manage_parties',
    moduleCode: 'contracts.price_registration',
    description: 'Cadastrar gerenciador, participantes e distribuição das quantidades',
    requiresReason: false,
  },
  {
    code: 'contracts:price_registration:configure',
    moduleCode: 'contracts.price_registration',
    description: 'Configurar regras de adesão e fluxos dos procedimentos das atas',
    requiresReason: false,
  },
  {
    code: 'contracts:price_registration:export',
    moduleCode: 'contracts.price_registration',
    description: 'Exportar relatórios das atas',
    requiresReason: false,
  },
  {
    code: 'contracts:pr_request:create',
    moduleCode: 'contracts.price_registration',
    description: 'Registrar pedidos de adesão, remanejamento, revisão de preço e cancelamento',
    requiresReason: false,
  },
  {
    code: 'contracts:pr_request:review',
    moduleCode: 'contracts.price_registration',
    description: 'Registrar manifestações e despachos nos procedimentos das atas',
    requiresReason: false,
  },
  {
    code: 'contracts:pr_request:decide',
    moduleCode: 'contracts.price_registration',
    description: 'Autorizar ou recusar adesões, remanejamentos, revisões e cancelamentos',
    requiresReason: true,
  },
] as const;

type PermissionCode =
  (typeof CORE_PERMISSIONS)[number]['code'] | (typeof CONTRACTS_PERMISSIONS)[number]['code'];

/** Quem consulta contratos vê valores e documentos (fase 04); o órgão pode retirar por perfil. */
const CONTRACT_DETAILS: PermissionCode[] = [
  'contracts:contract:value_read',
  'contracts:document:read',
];
const CONTRACTS_READ: PermissionCode[] = [
  'contracts:supplier:read',
  'contracts:contract:read',
  'contracts:designation:read',
  ...CONTRACT_DETAILS,
];
/** Gestor e fiscais leem só os contratos em que estão designados (escopo "D" da matriz). */
const CONTRACTS_ASSIGNED: PermissionCode[] = [
  'contracts:supplier:read',
  'contracts:contract:read_assigned',
  'contracts:designation:read',
  ...CONTRACT_DETAILS,
];
const SUPPLIER_REGISTRY: PermissionCode[] = [
  'contracts:supplier:create',
  'contracts:supplier:update',
  'contracts:supplier_document:manage',
];
const CONTRACTS_OFFICE: PermissionCode[] = [
  ...CONTRACTS_READ,
  ...SUPPLIER_REGISTRY,
  'contracts:contract:create',
  'contracts:contract:update',
  'contracts:contract:cancel',
  'contracts:designation:manage',
  'contracts:contract:export',
  'contracts:item:manage',
  'contracts:document:manage',
  'contracts:classification:manage',
];

/** Fiscalização (fase 05): quem consulta, quem registra (fiscais) e quem decide (gestor). */
const INSPECTION_READ: PermissionCode[] = [
  'contracts:inspection:read',
  'contracts:inspection_report:read',
];
/** Fiscais registram nos contratos em que estão designados (escopo D). */
const INSPECTION_INSPECTOR: PermissionCode[] = [
  ...INSPECTION_READ,
  'contracts:inspection:plan_manage',
  'contracts:inspection:perform',
  'contracts:inspection:evidence_manage',
  'contracts:occurrence:create',
  'contracts:communication:draft',
  'contracts:corrective_action:manage',
  'contracts:measurement:create',
  'contracts:inspection_report:issue',
];
/** O gestor aprova planos e comunicações, encerra ocorrências e atesta medições (não as registra). */
const INSPECTION_MANAGER: PermissionCode[] = [
  ...INSPECTION_READ,
  'contracts:inspection:plan_manage',
  'contracts:inspection:plan_approve',
  'contracts:inspection:perform',
  'contracts:inspection:evidence_manage',
  'contracts:occurrence:create',
  'contracts:occurrence:close',
  'contracts:communication:draft',
  'contracts:communication:approve',
  'contracts:corrective_action:manage',
  'contracts:measurement:attest',
  'contracts:inspection_report:issue',
];

/**
 * Acompanhamento financeiro (fase 06): o setor financeiro registra empenhos, notas, liquidações e
 * pagamentos; gestor e fiscais atestam notas e propõem glosas nos contratos em que estão
 * designados; gestor e autoridade decidem glosas.
 */
const FINANCE_READ: PermissionCode[] = ['contracts:finance:read'];
const FINANCE_REPORT: PermissionCode[] = [...FINANCE_READ, 'contracts:finance:report'];
const FINANCE_OFFICE: PermissionCode[] = [
  ...FINANCE_REPORT,
  'contracts:commitment:create',
  'contracts:commitment:move',
  'contracts:invoice:create',
  'contracts:settlement:create',
  'contracts:payment:create',
  'contracts:payment:out_of_order',
  'contracts:withholding_type:manage',
];
const FINANCE_INSPECTOR: PermissionCode[] = [
  ...FINANCE_READ,
  'contracts:invoice:attest',
  'contracts:glosa:propose',
];
const FINANCE_MANAGER: PermissionCode[] = [
  ...FINANCE_REPORT,
  'contracts:invoice:attest',
  'contracts:glosa:propose',
  'contracts:glosa:decide',
];

/**
 * Alterações contratuais (fase 07): o setor de contratos instrui e formaliza; gestor registra
 * pedidos; fiscais, financeiro e jurídico se manifestam; a autoridade decide.
 */
const CHANGES_READ: PermissionCode[] = ['contracts:change:read'];
const CHANGES_REVIEW: PermissionCode[] = [...CHANGES_READ, 'contracts:change:review'];
/** Mesma tabela da migração 0012 (aplicada aos perfis dos órgãos existentes). */
export const CHANGES_ROLE_GRANTS: Record<string, PermissionCode[]> = {
  contracts_office: [
    ...CHANGES_REVIEW,
    'contracts:change:request',
    'contracts:amendment:manage',
    'contracts:apostille:manage',
    'contracts:price_adjustment:manage',
    'contracts:rebalancing:manage',
    'contracts:change:formalize',
  ],
  contract_manager: [...CHANGES_REVIEW, 'contracts:change:request'],
  technical_inspector: CHANGES_REVIEW,
  sector_inspector: CHANGES_REVIEW,
  administrative_inspector: CHANGES_REVIEW,
  finance: CHANGES_REVIEW,
  legal: CHANGES_REVIEW,
  competent_authority: [
    ...CHANGES_REVIEW,
    'contracts:change:decide',
    'contracts:change:limit_override',
  ],
  tenant_admin: [...CHANGES_READ, 'contracts:change:configure'],
  internal_control: CHANGES_READ,
  viewer: CHANGES_READ,
  procurement_agent: CHANGES_READ,
};

/**
 * Atas de registro de preços (fase 08): setor de contratos e agente de contratação cadastram;
 * gestor pede adesões; financeiro e jurídico se manifestam; a autoridade decide.
 */
const PR_READ: PermissionCode[] = [
  'contracts:price_registration:read',
  'contracts:price_registration:value_read',
];
const PR_REVIEW: PermissionCode[] = [...PR_READ, 'contracts:pr_request:review'];
const PR_MAINTAIN: PermissionCode[] = [
  ...PR_READ,
  'contracts:price_registration:create',
  'contracts:price_registration:update',
  'contracts:price_registration:manage_items',
  'contracts:price_registration:manage_parties',
];
/** Mesma tabela da migração 0017 (aplicada aos perfis dos órgãos existentes). */
export const PRICE_REGISTRATION_ROLE_GRANTS: Record<string, PermissionCode[]> = {
  contracts_office: [
    ...PR_MAINTAIN,
    'contracts:price_registration:export',
    'contracts:pr_request:create',
    'contracts:pr_request:review',
  ],
  procurement_agent: [...PR_MAINTAIN, 'contracts:pr_request:create'],
  contract_manager: [...PR_REVIEW, 'contracts:pr_request:create'],
  finance: PR_REVIEW,
  legal: PR_REVIEW,
  competent_authority: [...PR_REVIEW, 'contracts:pr_request:decide'],
  tenant_admin: [
    ...PR_READ,
    'contracts:price_registration:configure',
    'contracts:price_registration:export',
  ],
  internal_control: PR_READ,
  viewer: PR_READ,
  technical_inspector: ['contracts:price_registration:read'],
  sector_inspector: ['contracts:price_registration:read'],
  administrative_inspector: ['contracts:price_registration:read'],
};

/**
 * Gestão documental (fase 10): o setor de contratos organiza, arquiva e confere a extração; quem
 * instrui processos analisa documentos; autoridade e controle interno veem os restritos.
 */
/** Mesma tabela da migração 0020 (aplicada aos perfis dos órgãos existentes). */
export const DOCUMENTS_ROLE_GRANTS: Record<string, PermissionCode[]> = {
  tenant_admin: [
    'contracts:document:restricted',
    'contracts:document:archive',
    'contracts:document:retention',
    'contracts:document:process',
  ],
  contracts_office: [
    'contracts:document:review',
    'contracts:document:restricted',
    'contracts:document:archive',
    'contracts:document:process',
  ],
  contract_manager: ['contracts:document:review'],
  procurement_agent: ['contracts:document:review'],
  finance: ['contracts:document:review'],
  legal: ['contracts:document:review'],
  competent_authority: ['contracts:document:restricted'],
  internal_control: ['contracts:document:restricted'],
};

/**
 * Permissões contratuais de cada perfil padrão. A migração 0003 aplica a mesma tabela aos perfis
 * dos órgãos já existentes, a 0004 acrescenta as da fase 03, a 0006 as da fase 04, a 0009 as da
 * fase 05, a 0010 as da fase 06, a 0012 as da fase 07, a 0017 as da fase 08 e a 0020 as da fase 10; mantenha-as iguais.
 */
const BASE_ROLE_GRANTS: Record<string, PermissionCode[]> = {
  tenant_admin: [
    ...CONTRACTS_READ,
    'contracts:contract:export',
    'contracts:classification:manage',
    ...INSPECTION_READ,
    'contracts:inspection:checklist_manage',
    ...FINANCE_REPORT,
    'contracts:withholding_type:manage',
  ],
  competent_authority: [
    ...CONTRACTS_READ,
    'contracts:contract:approve',
    'contracts:contract:export',
    ...INSPECTION_READ,
    ...FINANCE_REPORT,
    'contracts:payment:out_of_order',
    'contracts:glosa:decide',
  ],
  contract_manager: [...CONTRACTS_ASSIGNED, ...INSPECTION_MANAGER, ...FINANCE_MANAGER],
  technical_inspector: [...CONTRACTS_ASSIGNED, ...INSPECTION_INSPECTOR, ...FINANCE_INSPECTOR],
  sector_inspector: [...CONTRACTS_ASSIGNED, ...INSPECTION_INSPECTOR, ...FINANCE_INSPECTOR],
  administrative_inspector: [...CONTRACTS_ASSIGNED, ...INSPECTION_INSPECTOR, ...FINANCE_INSPECTOR],
  contracts_office: [
    ...CONTRACTS_OFFICE,
    ...INSPECTION_READ,
    'contracts:inspection:checklist_manage',
    'contracts:inspection_report:issue',
    ...FINANCE_REPORT,
  ],
  procurement_agent: [...CONTRACTS_READ, ...SUPPLIER_REGISTRY],
  finance: [
    'contracts:supplier:read',
    'contracts:contract:read',
    ...CONTRACT_DETAILS,
    'contracts:contract:export',
    'contracts:supplier_bank:read',
    'contracts:supplier_bank:manage',
    ...FINANCE_OFFICE,
  ],
  legal: [...CONTRACTS_READ, ...INSPECTION_READ, ...FINANCE_READ],
  internal_control: [
    ...CONTRACTS_READ,
    'contracts:contract:export',
    ...INSPECTION_READ,
    ...FINANCE_REPORT,
  ],
  viewer: [...CONTRACTS_READ, ...INSPECTION_READ, ...FINANCE_READ],
};

const WORKFLOW_ALL: PermissionCode[] = [
  'contracts:workflow:read',
  'contracts:workflow:design',
  'contracts:workflow:start',
  'contracts:workflow:assign',
  'contracts:workflow:cancel',
];
const WORKFLOW_PARTICIPANT: PermissionCode[] = [
  'contracts:workflow:read',
  'contracts:workflow:start',
];
/**
 * Fluxo genérico (fase 10): o setor de contratos desenha, distribui e cancela; quem participa de
 * processos inicia e acompanha; a consulta só lê. Decidir uma etapa vem da designação na tarefa.
 * Mesma tabela da migração 0023.
 */
export const WORKFLOW_ROLE_GRANTS: Record<string, PermissionCode[]> = {
  tenant_admin: WORKFLOW_ALL,
  contracts_office: WORKFLOW_ALL,
  ...Object.fromEntries(
    [
      'contract_manager',
      'procurement_agent',
      'finance',
      'legal',
      'competent_authority',
      'internal_control',
      'technical_inspector',
      'sector_inspector',
      'administrative_inspector',
    ].map((r) => [r, WORKFLOW_PARTICIPANT]),
  ),
  viewer: ['contracts:workflow:read'],
};

const REPORT_ALL: PermissionCode[] = [
  'contracts:report:read',
  'contracts:report:build',
  'contracts:report:schedule',
];
/**
 * Central de relatórios (fase 10): o setor de contratos, a administração e o controle interno
 * montam e agendam; gestor e financeiro montam; os demais perfis consultam e emitem. Mesma tabela
 * da migração 0026.
 */
export const REPORT_ROLE_GRANTS: Record<string, PermissionCode[]> = {
  tenant_admin: REPORT_ALL,
  contracts_office: REPORT_ALL,
  internal_control: REPORT_ALL,
  contract_manager: ['contracts:report:read', 'contracts:report:build'],
  finance: ['contracts:report:read', 'contracts:report:build'],
  ...Object.fromEntries(
    [
      'procurement_agent',
      'legal',
      'competent_authority',
      'technical_inspector',
      'sector_inspector',
      'administrative_inspector',
      'viewer',
    ].map((r) => [r, ['contracts:report:read'] as PermissionCode[]]),
  ),
};

/**
 * Integração PNCP (fase 11): o setor de contratos prepara, autoriza e importa; a autoridade
 * autoriza; a administração configura; gestor consulta; os demais acompanham. Mesma tabela da
 * migração 0029.
 */
export const PNCP_ROLE_GRANTS: Record<string, PermissionCode[]> = {
  tenant_admin: ['contracts:pncp:read', 'contracts:pncp:configure', 'contracts:pncp:consult'],
  contracts_office: [
    'contracts:pncp:read',
    'contracts:pncp:consult',
    'contracts:pncp:import',
    'contracts:pncp:prepare',
    'contracts:pncp:authorize',
    'contracts:pncp:delete',
  ],
  competent_authority: ['contracts:pncp:read', 'contracts:pncp:authorize', 'contracts:pncp:delete'],
  contract_manager: ['contracts:pncp:read', 'contracts:pncp:consult'],
  internal_control: ['contracts:pncp:read'],
  finance: ['contracts:pncp:read'],
  legal: ['contracts:pncp:read'],
  procurement_agent: ['contracts:pncp:read'],
};

/**
 * NexMind AI (fase 12): usa quem já acompanha contratos, sempre no próprio alcance; analisa quem
 * gere ou controla; redige minutas quem as assina no dia a dia; a administração configura. Mesma
 * tabela da migração 0032.
 */
export const AI_ROLE_GRANTS: Record<string, PermissionCode[]> = {
  tenant_admin: ['contracts:ai:configure'],
  competent_authority: ['contracts:ai:use'],
  contract_manager: ['contracts:ai:use', 'contracts:ai:analyze', 'contracts:ai:draft'],
  technical_inspector: ['contracts:ai:use', 'contracts:ai:draft'],
  sector_inspector: ['contracts:ai:use', 'contracts:ai:draft'],
  administrative_inspector: ['contracts:ai:use', 'contracts:ai:draft'],
  contracts_office: ['contracts:ai:use', 'contracts:ai:analyze', 'contracts:ai:draft'],
  finance: ['contracts:ai:use'],
  legal: ['contracts:ai:use', 'contracts:ai:analyze'],
  internal_control: ['contracts:ai:use', 'contracts:ai:analyze'],
};

/**
 * Pontos de atenção (fase 12, entrega 5): lê quem acompanha contratos; trata quem gere o contrato
 * ou o financeiro. Mesma tabela da migração 0036.
 */
export const ATTENTION_ROLE_GRANTS: Record<string, PermissionCode[]> = {
  competent_authority: ['contracts:attention:read'],
  contract_manager: ['contracts:attention:read', 'contracts:attention:manage'],
  technical_inspector: ['contracts:attention:read'],
  sector_inspector: ['contracts:attention:read'],
  administrative_inspector: ['contracts:attention:read'],
  contracts_office: ['contracts:attention:read', 'contracts:attention:manage'],
  finance: ['contracts:attention:read', 'contracts:attention:manage'],
  legal: ['contracts:attention:read'],
  internal_control: ['contracts:attention:read'],
};

/** Portal do Contratado (fase 13): quem vê e quem administra os acessos externos. */
export const PORTAL_ROLE_GRANTS: Record<string, PermissionCode[]> = {
  contract_manager: ['contracts:portal:read', 'contracts:portal:manage', 'contracts:portal:share'],
  technical_inspector: ['contracts:portal:read', 'contracts:portal:share'],
  sector_inspector: ['contracts:portal:read', 'contracts:portal:share'],
  administrative_inspector: ['contracts:portal:read', 'contracts:portal:share'],
  contracts_office: ['contracts:portal:read', 'contracts:portal:manage', 'contracts:portal:share'],
  internal_control: ['contracts:portal:read'],
  // Entrega 5: o financeiro acompanha as notas fiscais enviadas pela contratada.
  finance: ['contracts:portal:read'],
};

/** Obrigações e solicitações à contratada (fase 13, entrega 4). */
export const OBLIGATION_ROLE_GRANTS: Record<string, PermissionCode[]> = {
  contract_manager: [
    'contracts:obligation:read',
    'contracts:obligation:manage',
    'contracts:obligation:validate',
    'contracts:request:manage',
  ],
  technical_inspector: [
    'contracts:obligation:read',
    'contracts:obligation:manage',
    'contracts:request:manage',
  ],
  sector_inspector: [
    'contracts:obligation:read',
    'contracts:obligation:manage',
    'contracts:request:manage',
  ],
  administrative_inspector: [
    'contracts:obligation:read',
    'contracts:obligation:manage',
    'contracts:request:manage',
  ],
  contracts_office: [
    'contracts:obligation:read',
    'contracts:obligation:manage',
    'contracts:obligation:validate',
    'contracts:request:manage',
  ],
  internal_control: ['contracts:obligation:read'],
};

const GRANT_TABLES = [
  BASE_ROLE_GRANTS,
  CHANGES_ROLE_GRANTS,
  PRICE_REGISTRATION_ROLE_GRANTS,
  DOCUMENTS_ROLE_GRANTS,
  WORKFLOW_ROLE_GRANTS,
  REPORT_ROLE_GRANTS,
  PNCP_ROLE_GRANTS,
  AI_ROLE_GRANTS,
  ATTENTION_ROLE_GRANTS,
  PORTAL_ROLE_GRANTS,
  OBLIGATION_ROLE_GRANTS,
];
export const CONTRACTS_ROLE_GRANTS: Record<string, PermissionCode[]> = Object.fromEntries(
  [...new Set(GRANT_TABLES.flatMap((table) => Object.keys(table)))].map((role) => [
    role,
    GRANT_TABLES.flatMap((table) => table[role] ?? []),
  ]),
);

const EVERYONE: PermissionCode[] = ['core:org_unit:read', 'core:notification:read'];
const OVERSIGHT: PermissionCode[] = [
  ...EVERYONE,
  'core:user:read',
  'core:role:read',
  'core:settings:read',
  'core:audit:read',
];

/** Perfis padrão do órgão (inclui o Fiscal setorial, decisão F4). */
export const SYSTEM_ROLES: { code: string; name: string; permissions: PermissionCode[] }[] = [
  {
    code: 'tenant_admin',
    name: 'Administrador institucional',
    permissions: CORE_PERMISSIONS.map((p) => p.code),
  },
  { code: 'competent_authority', name: 'Autoridade competente', permissions: OVERSIGHT },
  { code: 'contract_manager', name: 'Gestor de contratos', permissions: EVERYONE },
  { code: 'technical_inspector', name: 'Fiscal técnico', permissions: EVERYONE },
  { code: 'sector_inspector', name: 'Fiscal setorial', permissions: EVERYONE },
  { code: 'administrative_inspector', name: 'Fiscal administrativo', permissions: EVERYONE },
  { code: 'procurement_agent', name: 'Agente de contratação', permissions: EVERYONE },
  { code: 'contracts_office', name: 'Setor de contratos', permissions: EVERYONE },
  { code: 'finance', name: 'Setor financeiro', permissions: EVERYONE },
  { code: 'legal', name: 'Assessoria jurídica', permissions: EVERYONE },
  {
    code: 'internal_control',
    name: 'Controle interno',
    permissions: [...OVERSIGHT, 'core:audit:verify', 'core:access_log:read'],
  },
  { code: 'viewer', name: 'Consulta', permissions: EVERYONE },
];

/** Segregação de funções padrão (PERMISSIONS_MATRIX.md, seção 4). */
export const DEFAULT_SOD_RULES = [
  { code: 'request_vs_approve', firstPermission: null, secondPermission: 'approve', mode: 'block' },
  {
    code: 'measurement_register_vs_attest',
    firstPermission: 'contracts:measurement:create',
    secondPermission: 'contracts:measurement:attest',
    mode: 'block',
  },
  {
    code: 'payment_register_vs_authorize',
    firstPermission: 'contracts:payment:create',
    secondPermission: 'contracts:payment:authorize',
    mode: 'block',
  },
  {
    code: 'invoice_register_vs_settle',
    firstPermission: 'contracts:invoice:create',
    secondPermission: 'contracts:settlement:create',
    mode: 'block',
  },
  {
    code: 'role_assign_self',
    firstPermission: null,
    secondPermission: 'core:role:assign',
    mode: 'block',
  },
  { code: 'admin_vs_business', firstPermission: null, secondPermission: 'approve', mode: 'warn' },
  {
    code: 'change_request_vs_decide',
    firstPermission: 'contracts:change:request',
    secondPermission: 'contracts:change:decide',
    mode: 'block',
  },
  {
    code: 'change_decide_vs_formalize',
    firstPermission: 'contracts:change:decide',
    secondPermission: 'contracts:change:formalize',
    mode: 'block',
    enabled: false,
  },
  {
    code: 'pr_request_vs_decide',
    firstPermission: 'contracts:pr_request:create',
    secondPermission: 'contracts:pr_request:decide',
    mode: 'block',
  },
  {
    code: 'workflow_start_vs_decide',
    firstPermission: 'contracts:workflow:start',
    secondPermission: 'approve',
    mode: 'block',
  },
  {
    code: 'pncp_prepare_vs_authorize',
    firstPermission: 'contracts:pncp:prepare',
    secondPermission: 'contracts:pncp:authorize',
    mode: 'block',
  },
] as const;
