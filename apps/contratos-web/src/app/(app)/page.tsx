import { Badge, Card, CardHeader, PageHeader, Stat } from '@nexmind/ui';
import { getMe } from '@/lib/me';

export const metadata = { title: 'Painel · NexContratos' };

const MODULE_LABELS: Record<string, string> = {
  'contracts.registry': 'Cadastros base e fornecedores',
  'contracts.import': 'Importação de dados',
  'contracts.core': 'Contratos e designações',
  'contracts.price_registration': 'Atas de registro de preços',
  'contracts.amendments': 'Aditivos, apostilamentos e garantias',
  'contracts.alerts': 'Alertas e tarefas',
  'contracts.documents': 'Documentos e assinaturas',
  'contracts.inspection': 'Fiscalização',
  'contracts.inspection_mobile': 'Fiscalização mobile offline',
  'contracts.finance': 'Financeiro',
  'contracts.outsourcing': 'Terceirização e conta vinculada',
  'contracts.supplier_portal': 'Portal do Fornecedor',
  'contracts.risks': 'Gestão de riscos',
  'contracts.pncp': 'Integração PNCP',
  'contracts.transparency': 'Transparência',
  'contracts.reports': 'Relatórios e indicadores',
  'contracts.ai': 'NexMind AI',
};

export default async function DashboardPage() {
  const me = await getMe();
  const firstName = (me.user.name ?? me.user.email ?? '').split(' ')[0];

  return (
    <>
      <PageHeader
        title={`Olá, ${firstName}`}
        description={`Você está em ${me.tenant.name}. O que aparece no menu depende do seu perfil e dos módulos contratados.`}
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label="Módulos ativos no plano" value={me.modules.length} />
        <Stat label="Permissões do seu perfil" value={me.permissions.length} />
        <Stat label="Órgão" value={<span className="text-xl">{me.tenant.slug}</span>} />
      </div>

      <Card className="mt-6">
        <CardHeader
          title="Módulos contratados"
          description="Módulos fora do plano ficam bloqueados na API, não só escondidos."
        />
        <ul className="grid gap-2 p-5 sm:grid-cols-2">
          {me.modules.map((code) => (
            <li
              key={code}
              className="flex items-center justify-between rounded-lg bg-surface-muted px-3 py-2 text-sm"
            >
              <span>{MODULE_LABELS[code] ?? code}</span>
              <Badge tone="ok">Ativo</Badge>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
