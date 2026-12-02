import type { NavItem } from '@nexmind/ui/next';
import type { Me } from './me';

interface Entry extends NavItem {
  permission?: string;
}

const ENTRIES: Entry[] = [
  { href: '/', label: 'Painel', icon: 'dashboard' },
  { href: '/usuarios', label: 'Usuários', icon: 'users', permission: 'core:user:read' },
  {
    href: '/unidades',
    label: 'Entidades e unidades',
    icon: 'building',
    permission: 'core:org_unit:read',
  },
  { href: '/perfis', label: 'Perfis de acesso', icon: 'key', permission: 'core:role:read' },
  { href: '/auditoria', label: 'Auditoria', icon: 'shield', permission: 'core:audit:read' },
  {
    href: '/acessos',
    label: 'Logs de acesso',
    icon: 'activity',
    permission: 'core:access_log:read',
  },
  {
    href: '/configuracoes',
    label: 'Configurações',
    icon: 'settings',
    permission: 'core:settings:read',
  },
  {
    href: '/notificacoes',
    label: 'Notificações',
    icon: 'bell',
    permission: 'core:notification:read',
  },
];

/** O menu só mostra o que o usuário pode abrir. A API continua sendo a barreira de verdade. */
export function navFor(me: Me): NavItem[] {
  return ENTRIES.filter((e) => !e.permission || me.permissions.includes(e.permission)).map(
    ({ href, label, icon }) => ({ href, label, icon }),
  );
}
