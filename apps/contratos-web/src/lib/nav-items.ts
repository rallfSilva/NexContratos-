import type { NavItem } from '@/components/nav';
import type { Me } from './me';

interface Entry extends NavItem {
  permission?: string;
}

const ENTRIES: Entry[] = [
  { href: '/', label: 'Painel', icon: '▦' },
  { href: '/usuarios', label: 'Usuários', icon: '☺', permission: 'core:user:read' },
  { href: '/unidades', label: 'Entidades e unidades', icon: '⌂', permission: 'core:org_unit:read' },
  { href: '/perfis', label: 'Perfis de acesso', icon: '⚿', permission: 'core:role:read' },
  { href: '/auditoria', label: 'Auditoria', icon: '✎', permission: 'core:audit:read' },
  { href: '/acessos', label: 'Logs de acesso', icon: '⇄', permission: 'core:access_log:read' },
  { href: '/configuracoes', label: 'Configurações', icon: '⚙', permission: 'core:settings:read' },
  { href: '/notificacoes', label: 'Notificações', icon: '✉', permission: 'core:notification:read' },
];

/** O menu só mostra o que o usuário pode abrir. A API continua sendo a barreira de verdade. */
export function navFor(me: Me): NavItem[] {
  return ENTRIES.filter((e) => !e.permission || me.permissions.includes(e.permission)).map(
    ({ href, label, icon }) => ({ href, label, icon }),
  );
}
