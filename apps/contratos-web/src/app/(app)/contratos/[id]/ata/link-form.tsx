'use client';

import type { ContractPriceRegistrationLink } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { Select } from '@nexmind/ui/next';
import { useActionState } from 'react';
import { FormField, FormMessage } from '@/components/form-bits';
import { linkContract } from '../../../atas/pedidos/actions';

interface Option {
  id: string;
  label: string;
}

/** Liga cada item do contrato a um item da ata (ou a nenhum) e escolhe a adesão, se houver. */
export function LinkForm({
  contractId,
  ata,
  contractItems,
  ataItems,
  accessions,
  current,
}: {
  contractId: string;
  ata: { id: string; number: string };
  contractItems: Option[];
  ataItems: Option[];
  accessions: Option[];
  current: ContractPriceRegistrationLink | null;
}) {
  const [state, action, pending] = useActionState(linkContract, {});
  const linked = new Map(
    (current?.items ?? []).map((i) => [i.contractItemId, i.priceRegistrationItemId]),
  );
  const v = (k: string, initial = '') => state.values?.[k] ?? initial;
  return (
    <form action={action} className="space-y-4 p-5" noValidate>
      <input type="hidden" name="contractId" value={contractId} />
      <input type="hidden" name="priceRegistrationId" value={ata.id} />
      <FormMessage message={state.message} />
      <FormField
        label="Adesão autorizada"
        name="requestId"
        hint="Obrigatória quando o órgão não é participante da ata."
      >
        <Select
          id="requestId"
          name="requestId"
          defaultValue={v('requestId', current?.requestId ?? accessions[0]?.id ?? '')}
        >
          <option value="">Sem adesão (órgão gerenciador ou participante)</option>
          {accessions.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </Select>
      </FormField>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-fg">Itens do contrato e itens da ata</legend>
        {contractItems.length === 0 ? (
          <p className="text-sm text-fg-muted">O contrato não tem itens.</p>
        ) : (
          contractItems.map((ci) => (
            <FormField key={ci.id} label={`Item do contrato ${ci.label}`} name={`item:${ci.id}`}>
              <Select
                id={`item:${ci.id}`}
                name={`item:${ci.id}`}
                defaultValue={v(`item:${ci.id}`, linked.get(ci.id) ?? '')}
              >
                <option value="">Não consome a ata</option>
                {ataItems.map((ai) => (
                  <option key={ai.id} value={ai.id}>
                    {ai.label}
                  </option>
                ))}
              </Select>
            </FormField>
          ))
        )}
      </fieldset>
      <div className="flex flex-wrap justify-end gap-2">
        {current ? (
          <Button type="submit" variant="ghost" name="unlink" value="1" disabled={pending}>
            Desfazer vínculo
          </Button>
        ) : null}
        <Button type="submit" disabled={pending}>
          {pending ? 'Salvando…' : `Ligar à ata ${ata.number}`}
        </Button>
      </div>
    </form>
  );
}
