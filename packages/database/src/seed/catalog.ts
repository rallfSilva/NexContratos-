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
  'contracts.inspection',
  'contracts.finance',
  'contracts.risks',
  'contracts.pncp',
  'contracts.supplier_portal',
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
    code: 'contracts:classification:manage',
    moduleCode: 'contracts.core',
    description: 'Configurar categorias e características contratuais',
    requiresReason: false,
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

/**
 * Permissões contratuais de cada perfil padrão. A migração 0003 aplica a mesma tabela aos perfis
 * dos órgãos já existentes, a 0004 acrescenta as da fase 03 e a 0006 as da fase 04; mantenha-as
 * iguais.
 */
export const CONTRACTS_ROLE_GRANTS: Record<string, PermissionCode[]> = {
  tenant_admin: [...CONTRACTS_READ, 'contracts:contract:export', 'contracts:classification:manage'],
  competent_authority: [
    ...CONTRACTS_READ,
    'contracts:contract:approve',
    'contracts:contract:export',
  ],
  contract_manager: CONTRACTS_ASSIGNED,
  technical_inspector: CONTRACTS_ASSIGNED,
  sector_inspector: CONTRACTS_ASSIGNED,
  administrative_inspector: CONTRACTS_ASSIGNED,
  contracts_office: CONTRACTS_OFFICE,
  procurement_agent: [...CONTRACTS_READ, ...SUPPLIER_REGISTRY],
  finance: [
    'contracts:supplier:read',
    'contracts:contract:read',
    ...CONTRACT_DETAILS,
    'contracts:contract:export',
    'contracts:supplier_bank:read',
    'contracts:supplier_bank:manage',
  ],
  legal: CONTRACTS_READ,
  internal_control: [...CONTRACTS_READ, 'contracts:contract:export'],
  viewer: CONTRACTS_READ,
};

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
] as const;
