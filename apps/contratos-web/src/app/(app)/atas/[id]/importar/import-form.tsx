'use client';

import { Badge, Button, Table, Td, Th } from '@nexmind/ui';
import { useActionState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import { type ImportState, importRegistrationItems } from '../../actions';

/** Envia a planilha para a prévia e, sem erros, confirma a gravação do mesmo arquivo. */
export function ImportForm({ registrationId }: { registrationId: string }) {
  const [state, action, pending] = useActionState<ImportState, FormData>(
    importRegistrationItems,
    {},
  );
  const preview = state.preview;
  const err = state.fieldErrors?.arquivo;
  return (
    <div className="space-y-5">
      <form action={action} className="space-y-4" noValidate>
        <input type="hidden" name="id" value={registrationId} />
        <FormMessage message={state.message} />
        <FormField label="Planilha (CSV ou XLSX)" name="arquivo" required error={err}>
          <input
            id="arquivo"
            name="arquivo"
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="block w-full text-sm"
            {...invalid('arquivo', err)}
          />
        </FormField>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? 'Validando…' : 'Ver prévia'}
        </Button>
      </form>

      {preview ? (
        <section aria-labelledby="previa" className="space-y-3" data-testid="import-preview">
          <h2 id="previa" className="text-base font-semibold text-heading">
            Prévia de {state.fileName}
          </h2>
          <p className="text-sm text-fg-muted">
            {preview.total} linha(s): {preview.valid} válida(s) e {preview.invalid} com erro.
          </p>
          <div className="overflow-x-auto">
            <Table>
              <caption className="sr-only">Prévia da importação</caption>
              <thead>
                <tr>
                  <Th>Linha</Th>
                  <Th>Item</Th>
                  <Th>Descrição</Th>
                  <Th>Quantidade</Th>
                  <Th>Preço</Th>
                  <Th>Resultado</Th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.line}>
                    <Td className="tabular-nums">{r.line}</Td>
                    <Td className="tabular-nums">{r.number ?? '—'}</Td>
                    <Td>{r.description ?? '—'}</Td>
                    <Td className="tabular-nums">
                      {r.registeredQuantity ?? '—'} {r.unit ?? ''}
                    </Td>
                    <Td className="tabular-nums">{r.unitPrice ?? '—'}</Td>
                    <Td>
                      {r.errors.length === 0 ? (
                        <Badge tone="ok">Válida</Badge>
                      ) : (
                        <ul className="text-xs text-critical-fg">
                          {r.errors.map((e) => (
                            <li key={e}>{e}</li>
                          ))}
                        </ul>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
          {preview.invalid === 0 && preview.valid > 0 ? (
            <form action={action}>
              <input type="hidden" name="id" value={registrationId} />
              <input type="hidden" name="confirm" value="true" />
              <Button type="submit" disabled={pending}>
                {pending ? 'Gravando…' : `Gravar ${preview.valid} item(ns)`}
              </Button>
            </form>
          ) : (
            <p className="text-sm text-critical-fg">
              Corrija as linhas com erro e envie a planilha de novo: nada é gravado enquanto houver
              erro.
            </p>
          )}
        </section>
      ) : null}
    </div>
  );
}
