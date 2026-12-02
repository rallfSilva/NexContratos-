import { PageHeader } from '@nexmind/ui';
import { ModulePlaceholder } from '@nexmind/ui/next';
import { notFound } from 'next/navigation';
import { FUTURE_MODULES } from '@/lib/nav-items';

export default async function FutureModulePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const mod = FUTURE_MODULES[slug];
  if (!mod) notFound();
  return (
    <>
      <PageHeader title={mod.label} description={mod.group} />
      <ModulePlaceholder
        title="Módulo em desenvolvimento"
        description={`${mod.label} faz parte do NexContratos e será liberado em uma próxima fase. Até lá, esta página não exibe dados nem simula funcionalidades.`}
      />
    </>
  );
}
