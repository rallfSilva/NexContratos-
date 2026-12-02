import { notFound } from 'next/navigation';
import { PageHeader } from '@nexmind/ui';
import { Demo } from './demo';

export const metadata = { title: 'Design system · NexContratos' };

/** Página de referência dos componentes. Só existe fora de produção. */
export default function DesignSystemPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <>
      <PageHeader
        title="Design system"
        description="Referência interna dos componentes e dos tokens. Os dados abaixo são exemplos de interface e não representam informações do órgão."
      />
      <Demo />
    </>
  );
}
