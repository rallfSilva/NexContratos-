import { CHANGE_TEMPLATE_KINDS, type ChangeDocumentTemplate } from '@nexmind/contracts';
import { Badge, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { updateTemplate } from '../../actions';
import { FieldsCard } from '../../fields-card';
import { TemplateForm } from '../../template-form';

export const metadata = { title: 'Modelo de documento · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Modelo criado.',
  salvo: 'Modelo salvo em nova versão.',
};

export default async function TemplatePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() =>
      api<ChangeDocumentTemplate>(`/v1/change-document-templates/${encodeURIComponent(id)}`),
    ),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const t = result.data;
  const configure = can(me, 'contracts:change:configure');
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Alterações contratuais', href: '/contratos/alteracoes' },
          { label: 'Configurações', href: '/contratos/alteracoes/configuracoes?aba=modelos' },
          { label: t.name },
        ]}
      />
      <PageHeader
        title={t.name}
        description={`${CHANGE_TEMPLATE_KINDS[t.kind]} · versão ${t.version} · atualizado em ${formatDateTime(t.updatedAt)}${t.updatedBy ? ` por ${t.updatedBy}` : ''}`}
      />
      <Flash message={sp.ok ? (OK[sp.ok] ?? null) : null} />
      <div className="mb-4 flex gap-2">
        {t.isDefault ? <Badge tone="info">Padrão</Badge> : null}
        {t.isSystem ? <Badge tone="neutral">Modelo do sistema</Badge> : null}
        <Badge tone={t.active ? 'ok' : 'neutral'}>{t.active ? 'Ativo' : 'Inativo'}</Badge>
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Modelo"
            description="Cada alteração gera uma nova versão; as minutas já emitidas guardam a versão usada."
          />
          <TemplateForm
            action={updateTemplate}
            hidden={{ id: t.id }}
            initial={{
              name: t.name,
              description: t.description ?? '',
              bodyHtml: t.bodyHtml,
              isDefault: String(t.isDefault),
              active: String(t.active),
            }}
            creating={false}
            readOnly={!configure}
          />
        </Card>
        <FieldsCard />
      </div>
    </>
  );
}
