'use client';

import {
  PR_DOCUMENT_KINDS,
  PR_PARTY_KINDS,
  PR_RESERVE_KINDS,
  PR_SUPPLIER_POSITIONS,
  type PrDocument,
  type PrItem,
  type PrParty,
  type PrSupplier,
} from '@nexmind/contracts';
import { DatePicker, Input, Select } from '@nexmind/ui/next';
import { useState } from 'react';
import { FormField, invalid } from '@/components/form-bits';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitSelect, KitTextarea } from '@/components/kit-field';
import {
  addParty,
  addRegistrationDocument,
  addRegistrationSupplier,
  extendRegistration,
  saveRegistrationItem,
} from '../actions';

export interface Option {
  id: string;
  name: string;
}

/** Inclui participante, gerenciador ou aderente: entidade do órgão ou órgão externo. */
export function PartyDialog({
  registrationId,
  orgs,
  agencies,
}: {
  registrationId: string;
  orgs: Option[];
  agencies: Option[];
}) {
  return (
    <FormDialog
      action={addParty}
      title="Incluir órgão na ata"
      description="Participantes entram na IRP e recebem quantidades; aderentes pedem adesão depois."
      triggerLabel="Incluir órgão"
      submitLabel="Incluir"
      hidden={{ id: registrationId }}
    >
      {(kit) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <KitSelect
            kit={kit}
            name="kind"
            label="Tipo de participação"
            required
            options={PR_PARTY_KINDS}
            initial="participante"
          />
          <FormField label="Órgão" name={kit.id('target')} required error={kit.err('target')}>
            <Select
              id={kit.id('target')}
              name="target"
              defaultValue={kit.v('target')}
              {...invalid(kit.id('target'), kit.err('target'))}
            >
              <option value="">Selecione</option>
              {orgs.length ? (
                <optgroup label="Entidades do órgão">
                  {orgs.map((o) => (
                    <option key={o.id} value={`org:${o.id}`}>
                      {o.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {agencies.length ? (
                <optgroup label="Órgãos externos">
                  {agencies.map((a) => (
                    <option key={a.id} value={`ext:${a.id}`}>
                      {a.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </Select>
          </FormField>
          <FormField label="Data de ingresso" name={kit.id('joinedOn')} error={kit.err('joinedOn')}>
            <DatePicker id={kit.id('joinedOn')} name="joinedOn" defaultValue={kit.v('joinedOn')} />
          </FormField>
          <div className="sm:col-span-2">
            <KitTextarea kit={kit} name="notes" label="Observações" />
          </div>
        </div>
      )}
    </FormDialog>
  );
}

/** Inclui fornecedor registrado (titular) ou do cadastro de reserva. */
export function SupplierDialog({
  registrationId,
  suppliers,
}: {
  registrationId: string;
  suppliers: { id: string; name: string; document: string }[];
}) {
  const [position, setPosition] = useState('titular');
  return (
    <FormDialog
      action={addRegistrationSupplier}
      title="Incluir fornecedor na ata"
      description="O fornecedor precisa estar no cadastro de fornecedores do órgão."
      triggerLabel="Incluir fornecedor"
      submitLabel="Incluir"
      hidden={{ id: registrationId }}
    >
      {(kit) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Fornecedor"
            name={kit.id('supplierId')}
            required
            error={kit.err('supplierId')}
            className="space-y-1.5 sm:col-span-2"
          >
            <Select
              id={kit.id('supplierId')}
              name="supplierId"
              defaultValue={kit.v('supplierId')}
              {...invalid(kit.id('supplierId'), kit.err('supplierId'))}
            >
              <option value="">Selecione</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.document})
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Posição" name={kit.id('position')} error={kit.err('position')}>
            <Select
              id={kit.id('position')}
              name="position"
              value={position}
              onChange={(e) => setPosition(e.target.value)}
            >
              {Object.entries(PR_SUPPLIER_POSITIONS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Select>
          </FormField>
          <KitInput kit={kit} name="classification" label="Classificação" initial="1" />
          {position === 'reserva' ? (
            <div className="sm:col-span-2">
              <KitSelect
                kit={kit}
                name="reserveKind"
                label="Condição da reserva"
                required
                options={PR_RESERVE_KINDS}
                initial="igualou_preco"
              />
            </div>
          ) : null}
          <FormField
            label="Assinatura da ata"
            name={kit.id('signedOn')}
            error={kit.err('signedOn')}
          >
            <DatePicker id={kit.id('signedOn')} name="signedOn" defaultValue={kit.v('signedOn')} />
          </FormField>
          <div className="sm:col-span-2">
            <KitTextarea kit={kit} name="notes" label="Observações" />
          </div>
        </div>
      )}
    </FormDialog>
  );
}

/**
 * Inclui ou altera item no rascunho, com a distribuição entre gerenciador e participantes. Sem
 * distribuição informada, a quantidade toda fica com o órgão (padrão da API).
 */
export function ItemDialog({
  registrationId,
  suppliers,
  parties,
  item,
  nextNumber,
}: {
  registrationId: string;
  suppliers: PrSupplier[];
  parties: PrParty[];
  item?: PrItem;
  nextNumber: number;
}) {
  const titulars = suppliers.filter((s) => s.position === 'titular' && s.status === 'ativo');
  const receivers = parties.filter((p) => p.active && p.kind !== 'nao_participante');
  const allocation = (partyId: string) =>
    item?.allocations.find((a) => a.partyId === partyId)?.quantity ?? '';
  return (
    <FormDialog
      action={saveRegistrationItem}
      title={item ? `Alterar o item ${item.number}` : 'Incluir item'}
      description="Use ponto ou vírgula como separador decimal."
      triggerLabel={item ? 'Alterar' : 'Incluir item'}
      triggerVariant={item ? 'ghost' : 'secondary'}
      submitLabel={item ? 'Salvar' : 'Incluir'}
      hidden={{ id: registrationId, ...(item ? { itemId: item.id } : {}) }}
    >
      {(kit) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <KitInput
            kit={kit}
            name="number"
            label="Número do item"
            required
            initial={String(item?.number ?? nextNumber)}
          />
          <KitInput kit={kit} name="lot" label="Lote" initial={item?.lot ?? null} />
          <div className="sm:col-span-2">
            <KitTextarea
              kit={kit}
              name="description"
              label="Descrição"
              required
              initial={item?.description ?? null}
            />
          </div>
          <KitInput kit={kit} name="unit" label="Unidade" required initial={item?.unit ?? null} />
          <KitInput
            kit={kit}
            name="catalogCode"
            label="Código no catálogo (CATMAT/CATSER)"
            initial={item?.catalogCode ?? null}
          />
          <KitInput kit={kit} name="brand" label="Marca" initial={item?.brand ?? null} />
          <KitInput kit={kit} name="model" label="Modelo" initial={item?.model ?? null} />
          <FormField
            label="Fornecedor registrado"
            name={kit.id('registrationSupplierId')}
            required
            error={kit.err('registrationSupplierId')}
            className="space-y-1.5 sm:col-span-2"
            {...(titulars.length === 0
              ? { hint: 'Inclua antes o fornecedor titular na aba Fornecedores.' }
              : {})}
          >
            <Select
              id={kit.id('registrationSupplierId')}
              name="registrationSupplierId"
              defaultValue={kit.v(
                'registrationSupplierId',
                item?.registrationSupplierId ?? titulars[0]?.id,
              )}
              {...invalid(kit.id('registrationSupplierId'), kit.err('registrationSupplierId'))}
            >
              {titulars.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </FormField>
          <KitInput
            kit={kit}
            name="registeredQuantity"
            label="Quantidade registrada"
            required
            initial={item?.registeredQuantity ?? null}
          />
          <KitInput
            kit={kit}
            name="unitPrice"
            label="Preço unitário (R$)"
            required
            initial={item?.unitPrice ?? null}
          />
          <KitInput kit={kit} name="region" label="Região" initial={item?.region ?? null} />
          {receivers.length > 1 ? (
            <fieldset className="space-y-3 sm:col-span-2">
              <legend className="text-sm font-medium text-fg">Distribuição entre os órgãos</legend>
              <p className="text-xs text-fg-subtle">
                A soma precisa ser igual à quantidade registrada para a ata entrar em vigor. Em
                branco, a quantidade toda fica com o órgão.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {receivers.map((p) => (
                  <FormField key={p.id} label={p.name} name={kit.id(`alloc:${p.id}`)}>
                    <Input
                      id={kit.id(`alloc:${p.id}`)}
                      name={`alloc:${p.id}`}
                      inputMode="decimal"
                      defaultValue={kit.v(`alloc:${p.id}`, allocation(p.id))}
                    />
                  </FormField>
                ))}
              </div>
            </fieldset>
          ) : null}
          <div className="sm:col-span-2">
            <KitTextarea
              kit={kit}
              name="specification"
              label="Especificação"
              initial={item?.specification ?? null}
            />
          </div>
        </div>
      )}
    </FormDialog>
  );
}

/** Prorrogação (art. 84 da Lei 14.133): só estende, com a prova de vantajosidade. */
export function ExtensionDialog({
  registrationId,
  endsOn,
  maxEndsOn,
}: {
  registrationId: string;
  endsOn: string;
  maxEndsOn: string | null;
}) {
  return (
    <FormDialog
      action={extendRegistration}
      title="Prorrogar a vigência da ata"
      description={
        maxEndsOn
          ? `Pela Lei 14.133 (art. 84), a vigência vai no máximo até ${maxEndsOn.split('-').reverse().join('/')}.`
          : 'Demonstre que o preço registrado continua vantajoso.'
      }
      triggerLabel="Prorrogar"
      submitLabel="Registrar prorrogação"
      hidden={{ id: registrationId }}
    >
      {(kit) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Novo fim da vigência"
            name={kit.id('endsOn')}
            required
            error={kit.err('endsOn')}
          >
            <DatePicker
              id={kit.id('endsOn')}
              name="endsOn"
              defaultValue={kit.v('endsOn', endsOn)}
            />
          </FormField>
          <FormField
            label="Data do termo"
            name={kit.id('effectiveOn')}
            required
            error={kit.err('effectiveOn')}
          >
            <DatePicker
              id={kit.id('effectiveOn')}
              name="effectiveOn"
              defaultValue={kit.v('effectiveOn')}
            />
          </FormField>
          <div className="sm:col-span-2">
            <KitTextarea
              kit={kit}
              name="justification"
              label="Justificativa (preço vantajoso)"
              required
              hint="Mínimo de 20 caracteres: cite a pesquisa de preços que comprova a vantagem."
            />
          </div>
        </div>
      )}
    </FormDialog>
  );
}

/** Anexa documento da ata ou nova versão de um documento vigente. */
export function RegistrationDocumentDialog({
  registrationId,
  replaces,
}: {
  registrationId: string;
  replaces?: PrDocument;
}) {
  const [kind, setKind] = useState<string>(replaces?.kind ?? 'ata_assinada');
  return (
    <FormDialog
      action={addRegistrationDocument}
      title={replaces ? `Nova versão de "${replaces.title}"` : 'Anexar documento'}
      description="PDF, PNG ou JPEG de até 10 MB. O arquivo fica guardado com o hash de integridade."
      triggerLabel={replaces ? 'Nova versão' : 'Anexar documento'}
      triggerVariant={replaces ? 'ghost' : 'secondary'}
      submitLabel="Enviar"
      hidden={{
        id: registrationId,
        supersedesId: replaces?.id ?? '',
        ...(replaces ? { kind: replaces.kind } : {}),
      }}
    >
      {(kit) => (
        <div className="grid gap-4 sm:grid-cols-2">
          {!replaces ? (
            <FormField label="Tipo" name={kit.id('kind')} required error={kit.err('kind')}>
              <Select
                id={kit.id('kind')}
                name="kind"
                value={kind}
                onChange={(e) => setKind(e.target.value)}
              >
                {Object.entries(PR_DOCUMENT_KINDS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : null}
          <KitInput
            kit={kit}
            name="title"
            label="Título"
            required
            initial={replaces?.title ?? null}
          />
          <FormField
            label="Data do documento"
            name={kit.id('documentDate')}
            error={kit.err('documentDate')}
          >
            <DatePicker
              id={kit.id('documentDate')}
              name="documentDate"
              defaultValue={kit.v('documentDate')}
            />
          </FormField>
          {kind === 'publicacao' ? (
            <>
              <KitInput
                kit={kit}
                name="publicationVehicle"
                label="Veículo de publicação"
                hint="Ex.: PNCP, Diário Oficial do Município"
              />
              <KitInput kit={kit} name="publicationReference" label="Referência (edição, link)" />
            </>
          ) : null}
          <FormField
            label="Arquivo"
            name={kit.id('arquivo')}
            required
            error={kit.err('arquivo')}
            className="space-y-1.5 sm:col-span-2"
          >
            <input
              id={kit.id('arquivo')}
              name="arquivo"
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              className="block w-full text-sm"
              {...invalid(kit.id('arquivo'), kit.err('arquivo'))}
            />
          </FormField>
          {replaces ? (
            <div className="sm:col-span-2">
              <KitTextarea kit={kit} name="reason" label="Motivo da nova versão" />
            </div>
          ) : null}
        </div>
      )}
    </FormDialog>
  );
}
