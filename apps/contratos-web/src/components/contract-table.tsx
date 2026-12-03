import { CONTRACT_STATUS, type ContractSummary } from '@nexmind/contracts';
import { Badge, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { SortHeader } from '@/components/sort-header';
import { CONTRACT_STATUS_TONE, endsLabel, formatDay, formatMoney } from '@/lib/contracts-ui';

export interface TableSort {
  sort: string;
  dir: 'asc' | 'desc';
  hrefFor: (sort: string, dir: 'asc' | 'desc') => string;
}

/** Tabela de contratos usada na lista (com ordenação), no fornecedor e no painel. */
export function ContractTable({
  items,
  caption,
  showSupplier = true,
  sort,
}: {
  items: ContractSummary[];
  caption: string;
  showSupplier?: boolean;
  sort?: TableSort;
}) {
  const head = (label: string, column: string, className?: string) =>
    sort ? (
      <SortHeader label={label} column={column} {...sort} {...(className ? { className } : {})} />
    ) : (
      <Th className={className}>{label}</Th>
    );
  return (
    <Table>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          {head('Contrato', 'numero')}
          {showSupplier ? head('Fornecedor', 'fornecedor') : null}
          {head('Vigência', 'fim')}
          {head('Valor vigente', 'valor', 'text-right')}
          {head('Situação', 'situacao')}
        </tr>
      </thead>
      <tbody>
        {items.map((c) => (
          <tr key={c.id}>
            <Td>
              <Link
                href={`/contratos/${c.id}`}
                className="font-medium text-primary hover:underline"
              >
                {c.number}
              </Link>
              <p className="line-clamp-2 max-w-md text-xs text-fg-muted">{c.object}</p>
              <p className="text-xs text-fg-subtle">
                {c.secretariat && c.secretariat.id !== c.managingUnit?.id
                  ? `${c.secretariat.name} · `
                  : ''}
                {c.managingUnit?.name ?? c.organization.name}
              </p>
            </Td>
            {showSupplier ? (
              <Td>
                {c.supplier.name}
                <p className="text-xs text-fg-subtle tabular-nums">{c.supplier.document}</p>
              </Td>
            ) : null}
            <Td className="whitespace-nowrap tabular-nums">
              {formatDay(c.startsOn)} a {formatDay(c.endsOn)}
              {(c.status === 'active' || c.status === 'suspended') && !c.isExpired ? (
                <p
                  className={c.daysToEnd <= 90 ? 'text-xs text-warn-fg' : 'text-xs text-fg-subtle'}
                >
                  {endsLabel(c.daysToEnd)}
                </p>
              ) : null}
            </Td>
            <Td className="text-right whitespace-nowrap tabular-nums">
              {formatMoney(c.currentValue)}
            </Td>
            <Td>
              <Badge tone={CONTRACT_STATUS_TONE[c.status]}>{CONTRACT_STATUS[c.status]}</Badge>
              {c.isExpired ? (
                <span className="mt-1 block">
                  <Badge tone="critical">Vencido</Badge>
                </span>
              ) : null}
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
