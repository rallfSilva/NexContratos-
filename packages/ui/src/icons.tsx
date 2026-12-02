import {
  Activity,
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  FileText,
  Info,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  Mail,
  Menu,
  Monitor,
  Moon,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  X,
  XCircle,
  type LucideIcon,
} from 'lucide-react';

/**
 * Ícones do design system (Lucide). Telas e menus usam NOMES, para que dados vindos de
 * componentes de servidor (como o menu) não precisem passar componentes React pela fronteira.
 */
export const ICONS = {
  activity: Activity,
  alert: AlertTriangle,
  bell: Bell,
  building: Building2,
  check: CheckCircle2,
  'chevron-down': ChevronDown,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  help: CircleHelp,
  document: FileText,
  info: Info,
  key: KeyRound,
  dashboard: LayoutDashboard,
  tasks: ListChecks,
  mail: Mail,
  menu: Menu,
  monitor: Monitor,
  moon: Moon,
  search: Search,
  settings: Settings,
  shield: ShieldCheck,
  sun: Sun,
  users: Users,
  close: X,
  error: XCircle,
} as const satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  className,
  size = 18,
}: {
  name: IconName;
  className?: string;
  size?: number;
}) {
  const Cmp = ICONS[name];
  return <Cmp aria-hidden="true" focusable="false" size={size} className={className} />;
}
