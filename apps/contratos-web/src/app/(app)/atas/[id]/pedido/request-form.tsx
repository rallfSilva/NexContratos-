'use client';

import { PR_CANCELLATION_REASONS } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { DatePicker, Input, Select, Textarea } from '@nexmind/ui/next';
import { startTransition, useActionState, useState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import { createRequest } from '../../pedidos/actions';

export type Track = 'adesao' | 'remanejamento' | 'revisao' | 'cancelamento';

export interface ItemOption {
  id: string;
  number: number;
  description: string;
  unit: string;
  supplierId: string;
  unitPrice: string | null;
  /** Adesão: quanto ainda cabe no limite total (texto da API) ou `null` sem limite. */
  limit: string | null;
}

export interface Named {
  id: string;
  name: string;
}

/**
 * Pedido a partir da ata: adesão (com quem adere, quando o órgão é o gerenciador), remanejamento
 * (linhas de quem cede para quem recebe), revisão de preço (preço pedido e de mercado por item do
 * fornecedor) e cancelamento do registro (hipótese e itens alcançados).
 */
export function RequestForm({
  track,
  priceRegistrationId,
  items,
  parties,
  suppliers,
  adherents,
  today,
}: {
  track: Track;
  priceRegistrationId: string;
  items: ItemOption[];
  parties: Named[];
  suppliers: Named[];
  /** Adesão recebida: quem pode aderir (entidades "org:" e órgãos externos "ext:"); vazio na solicitada. */
  adherents: { value: string; label: string }[];
  today: string;
}) {
  const [state, formAction, pending] = useActionState(createRequest, {});
  const v = (k: string, initial = '') => state.values?.[k] ?? initial;
  const err = (k: string) => state.fieldErrors?.[k];
  const [supplierId, setSupplierId] = useState(v('registrationSupplierId', suppliers[0]?.id ?? ''));
  const [rows, setRows] = useState(() => Math.max(1, Number(state.values?.rows ?? '1') || 1));
  const supplierItems = items.filter((i) => i.supplierId === supplierId);

  const text = (
    name: string,
    label: string,
    opts: { required?: boolean; hint?: string; area?: boolean } = {},
  ) => (
    <FormField
      label={label}
      name={name}
      required={opts.required}
      error={err(name)}
      {...(opts.hint ? { hint: opts.hint } : {})}
      className="space-y-1.5 sm:col-span-2"
    >
      {opts.area ? (
        <Textarea id={name} name={name} defaultValue={v(name)} {...invalid(name, err(name))} />
      ) : (
        <Input id={name} name={name} defaultValue={v(name)} {...invalid(name, err(name))} />
      )}
    </FormField>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => formAction(data));
      }}
      className="space-y-6"
      noValidate
    >
      <input type="hidden" name="priceRegistrationId" value={priceRegistrationId} />
      <input type="hidden" name="track" value={track} />
      <input type="hidden" name="rows" value={String(rows)} />
      <FormMessage message={state.message} />

      <fieldset className="grid gap-4 sm:grid-cols-2" disabled={pending}>
        <legend className="mb-2 text-base font-semibold text-heading">Pedido</legend>
        {track === 'adesao' && adherents.length > 0 ? (
          <FormField
            label="Órgão que adere"
            name="who"
            required
            error={err('externalAgencyId') ?? err('organizationId')}
            className="space-y-1.5 sm:col-span-2"
          >
            <Select id="who" name="who" defaultValue={v('who')}>
              <option value="">Selecione</option>
              {adherents.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        {track === 'revisao' || track === 'cancelamento' ? (
          <FormField
            label="Fornecedor registrado"
            name="registrationSupplierId"
            required
            error={err('registrationSupplierId')}
            className="space-y-1.5 sm:col-span-2"
          >
            <Select
              id="registrationSupplierId"
              name="registrationSupplierId"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        {track === 'cancelamento' ? (
          <>
            <FormField
              label="Hipótese de cancelamento"
              name="cancellationReason"
              required
              error={err('cancellationReason')}
              className="space-y-1.5 sm:col-span-2"
            >
              <Select
                id="cancellationReason"
                name="cancellationReason"
                defaultValue={v('cancellationReason', 'descumprimento_condicoes')}
              >
                {Object.entries(PR_CANCELLATION_REASONS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </Select>
            </FormField>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input
                type="checkbox"
                name="keepWithoutNewContracts"
                defaultChecked={v('keepWithoutNewContracts') === 'on'}
              />
              Manter o registro sem novas contratações enquanto durar a sanção (art. 28, § 1º)
            </label>
          </>
        ) : null}
        {text('description', 'Descrição', { required: true, area: true })}
        {text('justification', 'Justificativa', { required: true, area: true })}
        {track === 'adesao' ? (
          <>
            {text('advantageJustification', 'Vantagem da adesão (art. 86, § 2º, I)', {
              required: true,
              area: true,
              hint: 'Mínimo de 20 caracteres.',
            })}
            {text('marketCompatibility', 'Compatibilidade com o mercado (art. 86, § 2º, II)', {
              required: true,
              area: true,
              hint: 'Cite a pesquisa de preços. Mínimo de 20 caracteres.',
            })}
          </>
        ) : null}
        {text('legalBasis', 'Fundamento legal')}
        <FormField label="Data do pedido" name="requestedOn" required error={err('requestedOn')}>
          <DatePicker id="requestedOn" name="requestedOn" defaultValue={v('requestedOn', today)} />
        </FormField>
      </fieldset>

      <fieldset className="space-y-3" disabled={pending}>
        <legend className="mb-2 text-base font-semibold text-heading">Itens</legend>
        {track === 'adesao' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {items.map((i) => (
              <FormField
                key={i.id}
                label={`Item ${i.number}: quantidade pedida`}
                name={`qty:${i.id}`}
                hint={`${i.description} (${i.unit})${i.limit !== null ? ` · cabe até ${i.limit}` : ''}`}
              >
                <Input
                  id={`qty:${i.id}`}
                  name={`qty:${i.id}`}
                  inputMode="decimal"
                  defaultValue={v(`qty:${i.id}`)}
                />
              </FormField>
            ))}
            <p className="text-xs text-fg-subtle sm:col-span-2">
              Deixe em branco os itens que não entram no pedido.
            </p>
          </div>
        ) : null}

        {track === 'remanejamento' ? (
          <div className="space-y-3">
            {Array.from({ length: rows }, (_, r) => (
              <div key={r} className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-4">
                <FormField label={`Linha ${r + 1}: item`} name={`row${r}.itemId`}>
                  <Select
                    id={`row${r}.itemId`}
                    name={`row${r}.itemId`}
                    defaultValue={v(`row${r}.itemId`)}
                  >
                    {items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.number}. {i.description}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label={`Linha ${r + 1}: quem cede`} name={`row${r}.fromPartyId`}>
                  <Select
                    id={`row${r}.fromPartyId`}
                    name={`row${r}.fromPartyId`}
                    defaultValue={v(`row${r}.fromPartyId`)}
                  >
                    {parties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label={`Linha ${r + 1}: quem recebe`} name={`row${r}.partyId`}>
                  <Select
                    id={`row${r}.partyId`}
                    name={`row${r}.partyId`}
                    defaultValue={v(`row${r}.partyId`, parties[1]?.id ?? '')}
                  >
                    {parties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label={`Linha ${r + 1}: quantidade`} name={`row${r}.quantity`}>
                  <Input
                    id={`row${r}.quantity`}
                    name={`row${r}.quantity`}
                    inputMode="decimal"
                    defaultValue={v(`row${r}.quantity`)}
                  />
                </FormField>
              </div>
            ))}
            <Button type="button" variant="secondary" onClick={() => setRows((n) => n + 1)}>
              Adicionar linha
            </Button>
            {parties.length < 2 ? (
              <p className="text-sm text-warn-fg">
                O remanejamento precisa de ao menos dois órgãos na ata (inclua na aba
                Participantes).
              </p>
            ) : null}
          </div>
        ) : null}

        {track === 'revisao' ? (
          <div className="space-y-3">
            {supplierItems.length === 0 ? (
              <p className="text-sm text-fg-muted">O fornecedor escolhido não tem itens na ata.</p>
            ) : (
              supplierItems.map((i) => (
                <div key={i.id} className="grid gap-3 sm:grid-cols-2">
                  <FormField
                    label={`Item ${i.number}: preço pedido (R$)`}
                    name={`price:${i.id}`}
                    hint={`${i.description}${i.unitPrice ? ` · registrado ${i.unitPrice}` : ''}`}
                  >
                    <Input
                      id={`price:${i.id}`}
                      name={`price:${i.id}`}
                      inputMode="decimal"
                      defaultValue={v(`price:${i.id}`)}
                    />
                  </FormField>
                  <FormField
                    label={`Item ${i.number}: preço de mercado (R$)`}
                    name={`market:${i.id}`}
                  >
                    <Input
                      id={`market:${i.id}`}
                      name={`market:${i.id}`}
                      inputMode="decimal"
                      defaultValue={v(`market:${i.id}`)}
                    />
                  </FormField>
                </div>
              ))
            )}
            <p className="text-xs text-fg-subtle">
              Deixe em branco os itens que não mudam de preço.
            </p>
          </div>
        ) : null}

        {track === 'cancelamento' ? (
          <div className="space-y-2">
            {supplierItems.map((i) => (
              <label key={i.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="itemIds" value={i.id} />
                Item {i.number}: {i.description}
              </label>
            ))}
            <p className="text-xs text-fg-subtle">
              Sem itens marcados, o cancelamento alcança todos os itens do fornecedor.
            </p>
          </div>
        ) : null}
      </fieldset>

      <div className="flex justify-end border-t border-line pt-4">
        <Button type="submit" disabled={pending}>
          {pending ? 'Registrando…' : 'Registrar pedido'}
        </Button>
      </div>
    </form>
  );
}
