'use client';

import type { ContractItem } from '@nexmind/contracts';
import { Input, Textarea } from '@nexmind/ui/next';
import { FormField, invalid } from '@/components/form-bits';
import { FormDialog } from '@/components/form-dialog';
import type { FormState } from '@/lib/form-state';

/**
 * Inclui ou altera um item. No rascunho tudo muda; depois da aprovação, quantidade, unidade e
 * preço ficam travados (aditivo) e o motivo é obrigatório.
 */
export function ItemDialog({
  action,
  contractId,
  status,
  item,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  contractId: string;
  status: string;
  item?: ContractItem;
}) {
  const draft = status === 'draft';
  return (
    <FormDialog
      action={action}
      title={item ? `Alterar o item ${item.position}` : 'Incluir item'}
      {...(!draft
        ? { description: 'Contrato aprovado: quantidade, unidade e preço só mudam por aditivo.' }
        : {})}
      triggerLabel={item ? 'Alterar' : 'Incluir item'}
      triggerVariant={item ? 'ghost' : 'secondary'}
      submitLabel="Salvar item"
      hidden={{ contractId, status, itemId: item?.id ?? '' }}
    >
      {({ v, err, id }) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Descrição"
            name={id('description')}
            required
            error={err('description')}
            className="space-y-1.5 sm:col-span-2"
          >
            <Input
              id={id('description')}
              name="description"
              defaultValue={v('description', item?.description)}
              {...invalid(id('description'), err('description'))}
            />
          </FormField>
          <FormField label="Código" name={id('code')} error={err('code')}>
            <Input id={id('code')} name="code" defaultValue={v('code', item?.code)} />
          </FormField>
          <FormField label="Marca ou modelo" name={id('brandModel')} error={err('brandModel')}>
            <Input
              id={id('brandModel')}
              name="brandModel"
              defaultValue={v('brandModel', item?.brandModel)}
            />
          </FormField>
          <FormField label="Unidade" name={id('unit')} required error={err('unit')}>
            <Input
              id={id('unit')}
              name="unit"
              disabled={!draft}
              defaultValue={v('unit', item?.unit)}
              {...invalid(id('unit'), err('unit'))}
            />
          </FormField>
          <FormField label="Quantidade" name={id('quantity')} required error={err('quantity')}>
            <Input
              id={id('quantity')}
              name="quantity"
              inputMode="decimal"
              disabled={!draft}
              defaultValue={v('quantity', item?.quantity)}
              {...invalid(id('quantity'), err('quantity'))}
            />
          </FormField>
          <FormField
            label="Preço unitário (R$)"
            name={id('unitPrice')}
            required
            error={err('unitPrice')}
          >
            <Input
              id={id('unitPrice')}
              name="unitPrice"
              inputMode="decimal"
              disabled={!draft}
              defaultValue={v('unitPrice', item?.unitPrice)}
              {...invalid(id('unitPrice'), err('unitPrice'))}
            />
          </FormField>
          <FormField
            label="Especificação"
            name={id('specification')}
            error={err('specification')}
            className="space-y-1.5 sm:col-span-2"
          >
            <Textarea
              id={id('specification')}
              name="specification"
              defaultValue={v('specification', item?.specification)}
            />
          </FormField>
          <FormField
            label="Observações"
            name={id('notes')}
            error={err('notes')}
            className="space-y-1.5 sm:col-span-2"
          >
            <Textarea id={id('notes')} name="notes" defaultValue={v('notes', item?.notes)} />
          </FormField>
          {!draft ? (
            <FormField
              label="Motivo da alteração"
              name={id('reason')}
              required
              error={err('reason')}
              className="space-y-1.5 sm:col-span-2"
            >
              <Textarea
                id={id('reason')}
                name="reason"
                defaultValue={v('reason')}
                {...invalid(id('reason'), err('reason'))}
              />
            </FormField>
          ) : null}
        </div>
      )}
    </FormDialog>
  );
}
