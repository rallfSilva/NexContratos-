import type { BuilderDatasetInfo } from '@nexmind/contracts';
import { PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { previewBuilder, saveBuilderTemplate } from '../actions';
import { ReportBuilder } from './builder';

export const metadata = { title: 'Construtor de relatórios · NexContratos' };

export default async function BuilderPage() {
  const me = await getMe();
  if (!can(me, 'contracts:report:build')) return <Denied />;
  const datasets = await load(() => api<BuilderDatasetInfo[]>('/v1/report-builder/datasets'));
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Central de relatórios', href: '/inteligencia/relatorios' },
          { label: 'Construtor' },
        ]}
      />
      <PageHeader
        title="Construtor de relatórios"
        description="Monte uma consulta com os campos liberados para o seu perfil. O resultado mostra só os registros que você pode ver."
      />
      {datasets.error ? (
        <Problem error={datasets.error} />
      ) : (
        <ReportBuilder
          datasets={datasets.data}
          preview={previewBuilder}
          save={saveBuilderTemplate}
        />
      )}
    </>
  );
}
