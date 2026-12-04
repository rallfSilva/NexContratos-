import { Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Denied } from '@/components/problem';
import { can, getMe } from '@/lib/me';
import { createTemplate } from '../../actions';
import { FieldsCard } from '../../fields-card';
import { TemplateForm } from '../../template-form';

export const metadata = { title: 'Novo modelo de documento · NexContratos' };

export default async function NewTemplatePage() {
  const me = await getMe();
  if (!can(me, 'contracts:change:configure')) return <Denied />;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Alterações contratuais', href: '/contratos/alteracoes' },
          { label: 'Configurações', href: '/contratos/alteracoes/configuracoes?aba=modelos' },
          { label: 'Novo modelo' },
        ]}
      />
      <PageHeader title="Novo modelo de documento" />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Modelo" />
          <TemplateForm
            action={createTemplate}
            hidden={{}}
            initial={{ bodyHtml: '<h1>{{instrumento.titulo}}</h1>\n<p></p>' }}
            creating
            readOnly={false}
          />
        </Card>
        <FieldsCard />
      </div>
    </>
  );
}
