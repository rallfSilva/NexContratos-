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

## Estrutura da aplicação (AppShell)

`AppShell` (`@nexmind/ui/next`) monta a sidebar, o cabeçalho e a área de conteúdo.

- Sidebar com grupos (Início, Gestão contratual, Execução, Financeiro, Governança, Inteligência, Administração), estado ativo e tooltips quando recolhida. A preferência fica no cookie `nx-sidebar` e é lida no servidor, então a página não pisca.
- No celular, o menu abre em painel lateral com foco preso e fechamento por Esc.
- O cabeçalho mostra o breadcrumb (derivado da rota e dos rótulos do menu) e as ações que cada app passa: notificações, ajuda, tema, usuário e sair.
- O menu do `contratos-web` está em `src/lib/nav-items.ts`. Itens reais exigem permissão. Módulos ainda não construídos ficam marcados como "Em breve" e abrem `/modulos/<slug>`, que mostra `ModulePlaceholder` sem dados.
- Constantes usadas por componentes de servidor (`THEME_COOKIE`, `themeInitScript`, `SIDEBAR_COOKIE`) ficam em módulos sem `'use client'`. Importá-las de um módulo de cliente entrega uma referência, não o valor.

## Indicadores ainda sem dados

Indicadores e blocos de módulos que não existem ficam em borda tracejada, com cadeado e "Em breve", e nunca mostram número. `StatCard` só recebe valores que vieram da API.
