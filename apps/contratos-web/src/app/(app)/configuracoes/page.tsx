import { Badge, Button, Card, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { updateSetting } from './actions';

export const metadata = { title: 'Configurações · NexContratos' };

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; erro?: string; chave?: string }>;
}) {
  const { ok, erro, chave } = await searchParams;
  const me = await getMe();
  const canEdit = can(me, 'core:settings:update');
  const result = await load(() =>
    api<{ items: { key: string; value: unknown; requiresLocalValidation: boolean }[] }>(
      '/v1/settings',
    ),
  );
  if (result.error) return <Problem error={result.error} />;

  return (
    <>
      <PageHeader
        title="Configurações do órgão"
        description="Parâmetros que variam por ente. Toda alteração exige motivo e fica registrada na trilha de auditoria."
      />
      {ok ? (
        <p
          role="status"
          className="mb-4 rounded-lg border border-ok-line bg-ok-soft px-4 py-3 text-sm text-ok-fg"
        >
          ✓ Configuração “{ok}” atualizada e registrada na auditoria.
        </p>
      ) : null}
      {erro ? (
        <p
          role="alert"
          className="mb-4 rounded-lg border border-critical-line bg-critical-soft px-4 py-3 text-sm text-critical-fg"
        >
          ✕ {erro}
        </p>
      ) : null}

      <div className="space-y-4">
        {result.data.items.map((s) => (
          <Card key={s.key} className={chave === s.key ? 'border-critical-line p-5' : 'p-5'}>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-mono text-sm font-semibold text-heading">{s.key}</h2>
              {s.requiresLocalValidation ? (
                <Badge tone="warn">Validar com a legislação local</Badge>
              ) : null}
            </div>
            {canEdit ? (
              <form
                action={updateSetting}
                className="mt-4 grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end"
              >
                <input type="hidden" name="key" value={s.key} />
                <Field label="Valor" htmlFor={`v-${s.key}`}>
                  <input
                    id={`v-${s.key}`}
                    name="value"
                    defaultValue={JSON.stringify(s.value)}
                    className={inputClass}
                    required
                  />
                </Field>
                <Field
                  label="Motivo da alteração"
                  htmlFor={`r-${s.key}`}
                  hint="Mínimo de 10 caracteres."
                >
                  <input
                    id={`r-${s.key}`}
                    name="reason"
                    className={inputClass}
                    minLength={10}
                    required
                  />
                </Field>
                <Button type="submit" variant="secondary">
                  Salvar
                </Button>
              </form>
            ) : (
              <p className="mt-2 font-mono text-sm text-fg">{JSON.stringify(s.value)}</p>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}
