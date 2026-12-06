import {
  DOCUMENT_ACCESS_LEVELS,
  type DocumentCategory,
  GENERAL_DOCUMENT_KINDS,
} from '@nexmind/contracts';
import { Card, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { ActionForm } from '@/components/action-form';
import { Denied } from '@/components/problem';
import { api } from '@/lib/api';
import { DOC_MANAGE } from '@/lib/documents-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { createGeneralDocument } from './actions';

export const metadata = { title: 'Documento avulso · NexContratos' };

/** Inclusão de documento avulso (ofício, parecer, processo administrativo...). */
export default async function NewDocumentPage() {
  const me = await getMe();
  if (!can(me, DOC_MANAGE)) return <Denied />;
  const categories = await load(() =>
    api<{ items: DocumentCategory[] }>('/v1/document-categories'),
  );
  const restricted = can(me, 'contracts:document:restricted');
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Gestão documental', href: '/documentos' }, { label: 'Documento avulso' }]}
      />
      <PageHeader
        title="Incluir documento avulso"
        description="Documentos que não pertencem a um contrato, fornecedor ou ata: ofícios, memorandos, pareceres, normativos. Formatos aceitos: PDF, DOCX, XLSX e imagens."
      />
      <Card className="p-5">
        <ActionForm action={createGeneralDocument} submitLabel="Incluir documento">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Tipo" htmlFor="kind">
              <select id="kind" name="kind" className={inputClass}>
                {Object.entries(GENERAL_DOCUMENT_KINDS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Título" htmlFor="title">
              <input id="title" name="title" required className={inputClass} />
            </Field>
            <Field label="Número" htmlFor="documentNumber">
              <input id="documentNumber" name="documentNumber" className={inputClass} />
            </Field>
            <Field label="Número do processo" htmlFor="processNumber">
              <input id="processNumber" name="processNumber" className={inputClass} />
            </Field>
            <Field label="Data do documento" htmlFor="documentDate">
              <input id="documentDate" name="documentDate" type="date" className={inputClass} />
            </Field>
            <Field label="Validade" htmlFor="validUntil" hint="Deixe em branco se não vence.">
              <input id="validUntil" name="validUntil" type="date" className={inputClass} />
            </Field>
            <Field label="Categoria" htmlFor="categoryId">
              <select id="categoryId" name="categoryId" className={inputClass}>
                <option value="">Pela regra do tipo</option>
                {(categories.data?.items ?? [])
                  .filter((c) => c.active)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Etiquetas" htmlFor="tags" hint="Separe por vírgula.">
              <input id="tags" name="tags" className={inputClass} />
            </Field>
            {restricted ? (
              <>
                <Field label="Nível de acesso" htmlFor="accessLevel">
                  <select id="accessLevel" name="accessLevel" className={inputClass}>
                    {Object.entries(DOCUMENT_ACCESS_LEVELS).map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  label="Fundamentação do sigilo"
                  htmlFor="accessBasis"
                  hint="Obrigatória para documento sigiloso."
                >
                  <input id="accessBasis" name="accessBasis" className={inputClass} />
                </Field>
              </>
            ) : null}
          </div>
          <Field label="Descrição" htmlFor="description">
            <textarea id="description" name="description" rows={3} className={inputClass} />
          </Field>
          <Field label="Arquivo" htmlFor="arquivo">
            <input
              id="arquivo"
              name="arquivo"
              type="file"
              required
              className="block w-full text-sm"
            />
          </Field>
        </ActionForm>
      </Card>
    </>
  );
}
