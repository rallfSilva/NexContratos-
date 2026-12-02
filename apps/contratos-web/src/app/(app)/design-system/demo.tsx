'use client';

import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DataTable,
  Dialog,
  Drawer,
  Dropdown,
  EmptyState,
  Field,
  Tabs,
  Tooltip,
  type Column,
} from '@nexmind/ui';
import {
  Breadcrumb,
  DatePicker,
  Input,
  NotificationItem,
  SearchInput,
  Select,
  Textarea,
  ErrorState,
  LoadingState,
  ModulePlaceholder,
  Pagination,
  Skeleton,
  StatCard,
} from '@nexmind/ui/next';

const TOKENS = [
  ['canvas', 'bg-canvas'],
  ['surface', 'bg-surface'],
  ['surface-muted', 'bg-surface-muted'],
  ['line', 'bg-line'],
  ['heading', 'bg-heading'],
  ['primary', 'bg-primary'],
  ['hover', 'bg-hover'],
  ['sidebar', 'bg-sidebar'],
  ['ok-soft', 'bg-ok-soft'],
  ['warn-soft', 'bg-warn-soft'],
  ['critical-soft', 'bg-critical-soft'],
  ['info-soft', 'bg-info-soft'],
] as const;

interface Row {
  id: string;
  nome: string;
  situacao: 'ok' | 'warn';
  total: number;
}

const ROWS: Row[] = [
  { id: '1', nome: 'Exemplo A', situacao: 'ok', total: 12 },
  { id: '2', nome: 'Exemplo B', situacao: 'warn', total: 4 },
  { id: '3', nome: 'Exemplo C', situacao: 'ok', total: 27 },
];

const COLUMNS: Column<Row>[] = [
  { key: 'nome', header: 'Nome', sortValue: (r) => r.nome, render: (r) => r.nome },
  {
    key: 'situacao',
    header: 'Situação',
    render: (r) => <Badge tone={r.situacao}>{r.situacao === 'ok' ? 'Regular' : 'Atenção'}</Badge>,
  },
  {
    key: 'total',
    header: 'Total',
    sortValue: (r) => r.total,
    render: (r) => <span className="tabular-nums">{r.total}</span>,
    className: 'text-right',
  },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="mb-6">
      <CardHeader title={title} />
      <div className="space-y-4 p-5">{children}</div>
    </Card>
  );
}

export function Demo() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Section title="Superfícies e cores (tokens)">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {TOKENS.map(([name, cls]) => (
            <li key={name} className="text-xs text-fg-muted">
              <div className={`h-12 rounded-lg border border-line ${cls}`} />
              {name}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Botões e situações">
        <div className="flex flex-wrap gap-3">
          <Button>Primário</Button>
          <Button variant="secondary">Secundário</Button>
          <Button variant="ghost">Discreto</Button>
          <Button variant="danger">Perigo</Button>
          <Button disabled>Desabilitado</Button>
        </div>
        <div className="flex flex-wrap gap-3">
          <Badge tone="neutral">Neutro</Badge>
          <Badge tone="info">Informação</Badge>
          <Badge tone="ok">Regular</Badge>
          <Badge tone="warn">Atenção</Badge>
          <Badge tone="critical">Crítico</Badge>
        </div>
      </Section>

      <Section title="Formulários">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Texto" htmlFor="ds-texto">
            <Input id="ds-texto" placeholder="Digite aqui" />
          </Field>
          <Field label="Seleção" htmlFor="ds-select">
            <Select id="ds-select" defaultValue="b">
              <option value="a">Opção A</option>
              <option value="b">Opção B</option>
            </Select>
          </Field>
          <Field label="Data" htmlFor="ds-data" hint="Formato do seu navegador.">
            <DatePicker id="ds-data" />
          </Field>
          <Field label="Busca" htmlFor="ds-busca">
            <SearchInput id="ds-busca" label="Buscar" />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Observação" htmlFor="ds-obs">
              <Textarea id="ds-obs" />
            </Field>
          </div>
        </div>
      </Section>

      <Section title="Indicadores">
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Exemplo" value="123" hint="Valor de exemplo" icon="users" />
          <StatCard label="Com link" value="45" icon="building" href="/unidades" />
          <StatCard label="Sem ícone" value="6" />
        </div>
      </Section>

      <Section title="Estados">
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <LoadingState />
          </Card>
          <Card>
            <ErrorState description="Tente novamente em instantes." />
          </Card>
          <Card>
            <EmptyState title="Nenhum registro" description="Ainda não há itens a mostrar." />
          </Card>
          <Skeleton className="h-24" />
        </div>
        <ModulePlaceholder title="Módulo em desenvolvimento" />
      </Section>

      <Section title="Navegação">
        <Breadcrumb
          items={[
            { label: 'Início', href: '/' },
            { label: 'Referência', href: '#' },
            { label: 'Atual' },
          ]}
        />
        <Pagination page={2} pageCount={5} hrefFor={(p) => `?page=${p}`} />
      </Section>

      <Section title="Sobreposições">
        <div className="flex flex-wrap items-center gap-3">
          <Dialog
            title="Confirmar ação"
            description="Exemplo de diálogo com foco preso e fechamento por Esc."
            trigger={<Button variant="secondary">Abrir diálogo</Button>}
          >
            <p className="text-sm text-fg-muted">Conteúdo do diálogo.</p>
          </Dialog>
          <Drawer
            title="Painel lateral"
            open={open}
            onOpenChange={setOpen}
            trigger={<Button variant="secondary">Abrir painel</Button>}
          >
            <p className="text-sm text-fg-muted">Conteúdo do painel.</p>
          </Drawer>
          <Dropdown
            label="Ações"
            trigger={<Button variant="secondary">Menu de ações</Button>}
            items={[
              { label: 'Ação um' },
              { label: 'Ação dois' },
              { label: 'Excluir', danger: true },
            ]}
          />
          <Tooltip content="Dica contextual" side="top">
            <Button variant="ghost">Passe o mouse ou foque</Button>
          </Tooltip>
        </div>
        <Tabs
          items={[
            {
              value: 'a',
              label: 'Resumo',
              content: <p className="text-sm">Conteúdo do resumo.</p>,
            },
            {
              value: 'b',
              label: 'Detalhes',
              content: <p className="text-sm">Conteúdo dos detalhes.</p>,
            },
          ]}
        />
      </Section>

      <Section title="Notificações">
        <ul className="rounded-lg border border-line">
          <NotificationItem
            title="Título não lido"
            body="Texto de exemplo."
            timestamp="02/12/2026 09:14"
            read={false}
          />
          <NotificationItem title="Título lido" timestamp="01/12/2026 17:48" read />
        </ul>
      </Section>

      <Section title="Tabela com ordenação">
        <DataTable caption="Exemplo de tabela" columns={COLUMNS} rows={ROWS} rowKey={(r) => r.id} />
      </Section>
    </div>
  );
}
