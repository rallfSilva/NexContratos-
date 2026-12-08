import type { IconName } from '@nexmind/ui';
import type { ShellNavGroup } from '@nexmind/ui/next';
import type { Me } from './me';

interface Entry {
  href: string;
  label: string;
  icon: IconName;
  permission?: string;
  /** Basta uma destas permissões (ex.: ler todos os contratos ou só os designados). */
  anyPermission?: string[];
  /** Módulo do plano exigido (o item some se o órgão não contratou). */
  module?: string;
  soon?: boolean;
}

/** Módulos previstos e ainda não construídos. Cada um abre a página "em desenvolvimento". */
export const FUTURE_MODULES: Record<string, { label: string; icon: IconName; group: string }> = {
  ocorrencias: { label: 'Ocorrências', icon: 'siren', group: 'Execução' },
  'ordens-servico': { label: 'Ordens de serviço', icon: 'wrench', group: 'Execução' },
  medicoes: { label: 'Medições', icon: 'ruler', group: 'Execução' },
  riscos: { label: 'Riscos', icon: 'risk', group: 'Governança' },
  garantias: { label: 'Garantias', icon: 'lock', group: 'Governança' },
  documentos: { label: 'Documentos', icon: 'folder', group: 'Governança' },
  relatorios: { label: 'Relatórios', icon: 'chart', group: 'Inteligência' },
  indicadores: { label: 'Indicadores', icon: 'gauge', group: 'Inteligência' },
  'nexmind-ai': { label: 'NexMind AI', icon: 'sparkles', group: 'Inteligência' },
};

const soon = (slug: string): Entry => {
  const m = FUTURE_MODULES[slug]!;
  return { href: `/modulos/${slug}`, label: m.label, icon: m.icon, soon: true };
};

const GROUPS: { label: string; items: Entry[] }[] = [
  {
    label: 'Início',
    items: [
      { href: '/', label: 'Painel', icon: 'dashboard' },
      { href: '/minha-area', label: 'Minha área', icon: 'user' },
    ],
  },
  {
    label: 'Gestão contratual',
    items: [
      {
        href: '/contratos',
        label: 'Contratos',
        icon: 'contract',
        anyPermission: ['contracts:contract:read', 'contracts:contract:read_assigned'],
        module: 'contracts.core',
      },
      {
        href: '/atas',
        label: 'Atas de registro de preços',
        icon: 'clipboard',
        permission: 'contracts:price_registration:read',
        module: 'contracts.price_registration',
      },
      {
        href: '/fornecedores',
        label: 'Fornecedores',
        icon: 'truck',
        permission: 'contracts:supplier:read',
        module: 'contracts.registry',
      },
      {
        href: '/gestores-fiscais',
        label: 'Gestores e fiscais',
        icon: 'user-check',
        permission: 'contracts:designation:read',
        module: 'contracts.core',
      },
      {
        href: '/contratos/alteracoes',
        label: 'Alterações contratuais',
        icon: 'file-plus',
        permission: 'contracts:change:read',
        module: 'contracts.amendments',
      },
      {
        href: '/acessos-externos',
        label: 'Portal da contratada',
        icon: 'key',
        permission: 'contracts:portal:read',
        module: 'contracts.supplier_portal',
      },
    ],
  },
  {
    label: 'Execução',
    items: [
      {
        href: '/fiscalizacao',
        label: 'Fiscalização',
        icon: 'inspect',
        permission: 'contracts:inspection:read',
        module: 'contracts.inspection',
      },
      {
        href: '/fiscalizacao/ocorrencias',
        label: 'Ocorrências',
        icon: 'siren',
        permission: 'contracts:inspection:read',
        module: 'contracts.inspection',
      },
      {
        href: '/fiscalizacao/comunicacoes',
        label: 'Comunicações',
        icon: 'mail',
        permission: 'contracts:inspection:read',
        module: 'contracts.inspection',
      },
      {
        href: '/fiscalizacao/medicoes',
        label: 'Medições',
        icon: 'ruler',
        permission: 'contracts:inspection:read',
        module: 'contracts.inspection',
      },
      {
        href: '/minhas-tarefas',
        label: 'Minhas tarefas',
        icon: 'tasks',
      },
      {
        href: '/fluxos',
        label: 'Fluxos de trabalho',
        icon: 'clipboard',
        permission: 'contracts:workflow:read',
        module: 'contracts.workflows',
      },
      soon('ordens-servico'),
    ],
  },
  {
    label: 'Financeiro',
    items: [
      {
        href: '/financeiro',
        label: 'Visão financeira',
        icon: 'gauge',
        permission: 'contracts:finance:read',
        module: 'contracts.finance',
      },
      {
        href: '/financeiro/empenhos',
        label: 'Empenhos',
        icon: 'wallet',
        permission: 'contracts:finance:read',
        module: 'contracts.finance',
      },
      {
        href: '/financeiro/notas',
        label: 'Notas fiscais',
        icon: 'receipt',
        permission: 'contracts:finance:read',
        module: 'contracts.finance',
      },
      {
        href: '/financeiro/liquidacoes',
        label: 'Liquidações',
        icon: 'approve',
        permission: 'contracts:finance:read',
        module: 'contracts.finance',
      },
      {
        href: '/financeiro/pagamentos',
        label: 'Pagamentos',
        icon: 'banknote',
        permission: 'contracts:finance:read',
        module: 'contracts.finance',
      },
      {
        href: '/financeiro/glosas',
        label: 'Glosas',
        icon: 'file-pen',
        permission: 'contracts:finance:read',
        module: 'contracts.finance',
      },
      {
        href: '/financeiro/retencoes',
        label: 'Tipos de retenção',
        icon: 'settings',
        permission: 'contracts:finance:read',
        module: 'contracts.finance',
      },
      {
        href: '/financeiro/saldos',
        label: 'Saldos',
        icon: 'piggy',
        permission: 'contracts:finance:read',
        module: 'contracts.finance',
      },
      {
        href: '/financeiro/relatorios',
        label: 'Relatórios financeiros',
        icon: 'chart',
        permission: 'contracts:finance:read',
        module: 'contracts.finance',
      },
      {
        href: '/financeiro/configuracoes',
        label: 'Configurações do financeiro',
        icon: 'settings',
        permission: 'contracts:finance:read',
        module: 'contracts.finance',
      },
    ],
  },
  {
    label: 'Governança',
    items: [
      {
        href: '/documentos',
        label: 'Gestão documental',
        icon: 'folder',
        permission: 'contracts:document:read',
        module: 'contracts.documents',
      },
      {
        href: '/documentos/repositorio',
        label: 'Repositório de documentos',
        icon: 'search',
        permission: 'contracts:document:read',
        module: 'contracts.documents',
      },
      { href: '/calendario', label: 'Calendário institucional', icon: 'clipboard' },
      {
        href: '/integracoes/pncp/publicacoes',
        label: 'Publicações no PNCP',
        icon: 'document',
        permission: 'contracts:pncp:read',
        module: 'contracts.pncp',
      },
      {
        href: '/integracoes/pncp',
        label: 'Integração PNCP',
        icon: 'activity',
        permission: 'contracts:pncp:read',
        module: 'contracts.pncp',
      },
      {
        href: '/riscos',
        label: 'Pontos de atenção',
        icon: 'risk',
        permission: 'contracts:attention:read',
        module: 'contracts.risks',
      },
      ...['garantias'].map(soon),
      { href: '/auditoria', label: 'Auditoria', icon: 'shield', permission: 'core:audit:read' },
    ],
  },
  {
    label: 'Inteligência',
    items: [
      {
        href: '/inteligencia/relatorios',
        label: 'Central de relatórios',
        icon: 'chart',
        permission: 'contracts:report:read',
      },
      {
        href: '/inteligencia/painel',
        label: 'Visão de governança',
        icon: 'gauge',
        permission: 'contracts:report:read',
      },
      {
        href: '/inteligencia/nexmind-ai',
        label: 'NexMind AI',
        icon: 'sparkles',
        permission: 'contracts:ai:use',
        module: 'contracts.ai',
      },
      {
        href: '/inteligencia/nexmind-ai/minutas',
        label: 'Minutas com IA',
        icon: 'document',
        permission: 'contracts:ai:draft',
        module: 'contracts.ai',
      },
      {
        href: '/inteligencia/nexmind-ai/configuracoes',
        label: 'Configurações do NexMind AI',
        icon: 'sparkles',
        permission: 'contracts:ai:configure',
        module: 'contracts.ai',
      },
      ...['indicadores'].map(soon),
    ],
  },
  {
    label: 'Administração',
    items: [
      { href: '/usuarios', label: 'Usuários', icon: 'users', permission: 'core:user:read' },
      {
        href: '/instituicoes',
        label: 'Instituições',
        icon: 'home',
        permission: 'core:org_unit:read',
      },
      {
        href: '/unidades',
        label: 'Estrutura organizacional',
        icon: 'building',
        permission: 'core:org_unit:read',
      },
      { href: '/perfis', label: 'Perfis e permissões', icon: 'key', permission: 'core:role:read' },
      {
        href: '/acessos-de-suporte',
        label: 'Acessos de suporte',
        icon: 'shield',
        permission: 'core:support_access:approve',
      },
      {
        href: '/acessos',
        label: 'Logs de acesso',
        icon: 'activity',
        permission: 'core:access_log:read',
      },
      {
        href: '/notificacoes',
        label: 'Notificações',
        icon: 'bell',
        permission: 'core:notification:read',
      },
      {
        href: '/configuracoes',
        label: 'Configurações',
        icon: 'settings',
        permission: 'core:settings:read',
      },
      {
        href: '/plano-e-uso',
        label: 'Plano e uso',
        icon: 'gauge',
        permission: 'core:settings:read',
      },
    ],
  },
];

/** O menu só mostra o que o usuário pode abrir. A API continua sendo a barreira de verdade. */
export function navFor(me: Me): ShellNavGroup[] {
  return GROUPS.map((g) => ({
    label: g.label,
    items: g.items
      .filter((e) => !e.permission || me.permissions.includes(e.permission))
      .filter((e) => !e.anyPermission || e.anyPermission.some((p) => me.permissions.includes(p)))
      .filter((e) => !e.module || me.modules.includes(e.module))
      .map(({ href, label, icon, soon: s }) => ({ href, label, icon, soon: s })),
  })).filter((g) => g.items.length > 0);
}
