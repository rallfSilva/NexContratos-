import type { ContractList } from '@nexmind/contracts';
import { buttonClass, Card, Field, inputClass } from '@nexmind/ui';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';

/** Primeiro passo dos cadastros da fiscalização: escolher um contrato vigente ou suspenso. */
export async function ContractPicker() {
  const [active, suspended] = await Promise.all([
    load(() => api<ContractList>('/v1/contracts?situacao=active&limit=200&ordem=numero')),
    load(() => api<ContractList>('/v1/contracts?situacao=suspended&limit=200&ordem=numero')),
  ]);
  if (active.error) return <Problem error={active.error} />;
  const contracts = [...active.data.items, ...(suspended.data?.items ?? [])];
  return (
    <Card className="p-5">
      {contracts.length === 0 ? (
        <p className="text-sm text-fg-muted">Nenhum contrato vigente ou suspenso disponível.</p>
      ) : (
        <form method="get" className="flex flex-wrap items-end gap-3">
          <Field label="Contrato" htmlFor="contrato">
            <select
              id="contrato"
              name="contrato"
              required
              className={`${inputClass} max-w-full sm:min-w-72`}
            >
              {contracts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.number} · {c.supplier.name}
                </option>
              ))}
            </select>
          </Field>
          <button type="submit" className={buttonClass('primary')}>
            Continuar
          </button>
        </form>
      )}
    </Card>
  );
}

export const isUuid = (v: string | undefined): v is string => /^[0-9a-f-]{36}$/i.test(v ?? '');
