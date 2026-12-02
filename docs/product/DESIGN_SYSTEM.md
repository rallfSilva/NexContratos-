# Design system NexContratos

Pacote `@nexmind/ui`, consumido como código-fonte pelos dois apps (`contratos-web` e `admin`).

## Tokens

- Marca: `packages/config/tailwind/nexmind.css` (paleta oficial; turquesa `#0CC2AC` só no logo).
- Semânticos: `packages/ui/styles.css`. Os componentes usam `bg-surface`, `text-fg`, `border-line`, `text-heading`, `bg-primary` e os pares `*-soft`, `*-line`, `*-fg` para ok, atenção, crítico e informação. Nunca use cores literais (`slate-*`, `white`) em telas novas.
- Tema escuro: classe `dark` no `<html>`. O script `themeInitScript` (no `<head>`) aplica a preferência salva no cookie `nx-theme` (`light`, `dark` ou `system`) antes da pintura, sem piscar. `ThemeToggle` altera a preferência.

## Componentes

- `@nexmind/ui`: Button, Card, CardHeader, Badge, Table/Th/Td, PageHeader, EmptyState, Stat, Field, Icon, ThemeToggle, Dialog, Drawer, Dropdown, Tabs, Tooltip (Radix) e DataTable (ordenação por coluna).
- `@nexmind/ui/next` (dependem do Next): Nav, MobileMenu, Input, Select, Textarea, DatePicker (`type="date"` nativo), SearchInput, Skeleton, LoadingState, ErrorState, ModulePlaceholder, Breadcrumb, Pagination, StatCard, NotificationItem.
- Ícones: Lucide, por nome (`<Icon name="users" />`). Para um novo ícone, registre-o em `packages/ui/src/icons.tsx`.
- `DataTable` recebe funções (`render`), então só pode ser usado dentro de componentes de cliente.

## Referência visual

`/design-system` no `contratos-web` lista todos os componentes e estados. A rota só existe fora de produção e usa exemplos de interface, não dados do órgão.
