import { CONTRACT_STATUS, type ContractSummary } from '@nexmind/contracts';
import { Badge, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { CONTRACT_STATUS_TONE, endsLabel, formatDay, formatMoney } from '@/lib/contracts-ui';

/** Tabela de contratos usada na lista, no fornecedor e no painel. */
export function ContractTable({
  items,
  caption,
  showSupplier = true,
}: {
  items: ContractSummary[];
  caption: string;
  showSupplier?: boolean;
}) {
  return (
    <Table>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          <Th>Contrato</Th>
          {showSupplier ? <Th>Fornecedor</Th> : null}
          <Th>Vigência</Th>
          <Th className="text-right">Valor global</Th>
          <Th>Situação</Th>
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
                {c.managingUnit?.name ?? c.organization.name}
              </p>
            </Td>
            {showSupplier ? <Td>{c.supplier.name}</Td> : null}
            <Td className="whitespace-nowrap tabular-nums">
              {formatDay(c.startsOn)} a {formatDay(c.endsOn)}
              {c.status === 'active' ? (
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
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
