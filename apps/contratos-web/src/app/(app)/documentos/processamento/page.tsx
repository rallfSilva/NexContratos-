import { Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Denied } from '@/components/problem';
import { DOC_PROCESS } from '@/lib/documents-ui';
import { can, getMe } from '@/lib/me';
import { processPending } from './actions';

export const metadata = { title: 'Fila de processamento · NexContratos' };

/** Fila de processamento documental (fase 10, tela 5; administração). */
export default async function ProcessingQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ enfileirados?: string; restantes?: string }>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, DOC_PROCESS)) return <Denied />;
  const queued = Number(sp.enfileirados ?? Number.NaN);
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Gestão documental', href: '/documentos' }, { label: 'Processamento' }]}
      />
      <PageHeader
        title="Fila de processamento"
        description="Extração de texto, OCR (quando ligado no ambiente), campos por regra e conferência do SHA-256. Roda no worker, um arquivo por vez."
      />
      <Flash
        message={
          Number.isFinite(queued)
            ? `${queued} documento(s) enviados para processamento. Restam ${sp.restantes ?? 0} sem processar.`
            : null
        }
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Processar pendentes"
            description="Envia um lote dos documentos que ainda não passaram pela extração. Repita até zerar os restantes."
          />
          <div className="p-5">
            <ActionForm action={processPending} submitLabel="Enviar lote para processamento" />
          </div>
        </Card>
        <Card>
          <CardHeader title="Como acompanhar" />
          <ul className="list-disc space-y-2 p-5 pl-10 text-sm text-fg-muted">
            <li>
              Cada documento mostra a situação, as ressalvas e os campos na aba{' '}
              <strong>Processamento</strong> do{' '}
              <Link href="/documentos/repositorio" className="text-primary hover:underline">
                repositório
              </Link>
              .
            </li>
            <li>
              Sem OCR ligado (<code>OCR_MODE=off</code>), imagens e PDFs digitalizados ficam com a
              ressalva “OCR desativado”.
            </li>
            <li>Arquivo ainda na verificação antivírus espera e é tentado de novo.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
