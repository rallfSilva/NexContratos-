import { Card, PageHeader } from '@nexmind/ui';
import { InstallApp } from '@nexmind/ui/next';

export const metadata = { title: 'Instalar no aparelho · Portal Contratado' };

export default function InstallPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Instalar no aparelho"
        description="Abra o sistema como um app no celular, tablet ou computador, com ícone próprio."
      />
      <Card className="p-5">
        <InstallApp
          appName="Portal Contratado"
          version={process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev'}
        />
      </Card>
    </div>
  );
}
