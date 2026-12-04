import { Card, CardHeader } from '@nexmind/ui';
import { api } from '@/lib/api';
import { load } from '@/lib/load';

/** Campos que os modelos podem usar, com a descrição de cada um. */
export async function FieldsCard() {
  const r = await load(() =>
    api<{ items: { key: string; label: string }[] }>('/v1/change-document-templates/fields'),
  );
  return (
    <Card>
      <CardHeader title="Campos disponíveis" description="Copie o campo com as chaves duplas." />
      <dl className="max-h-[70vh] space-y-2 overflow-y-auto p-5 text-sm">
        {(r.data?.items ?? []).map((f) => (
          <div key={f.key}>
            <dt className="font-mono text-xs text-heading">{`{{${f.key}}}`}</dt>
            <dd className="text-fg-muted">{f.label}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
