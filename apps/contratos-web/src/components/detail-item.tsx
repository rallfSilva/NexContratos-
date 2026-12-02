import type { ReactNode } from 'react';

/** Par rótulo e valor de uma ficha de cadastro. */
export function DetailItem({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="font-medium break-words text-fg">{value ?? '—'}</dd>
    </div>
  );
}
