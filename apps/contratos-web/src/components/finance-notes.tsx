import { FINANCE_DISCLAIMER } from '@nexmind/contracts';

/** Avisos que não impediram a gravação (ex.: empenhado acima do valor do contrato). */
export function Warnings({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div
      role="status"
      className="mb-4 rounded-lg border border-warn-line bg-warn-soft px-3 py-2 text-sm text-warn-fg"
    >
      <p className="font-medium">Atenção</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {items.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>
    </div>
  );
}

/** Lembra que o sistema acompanha; os atos oficiais são feitos no sistema contábil. */
export function FinanceDisclaimer({ text = FINANCE_DISCLAIMER }: { text?: string }) {
  return <p className="mt-6 text-xs text-fg-subtle">{text}</p>;
}
