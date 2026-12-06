'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

/** Inclui documento avulso: metadados em JSON (`dados`) e o arquivo (`arquivo`). */
export async function createGeneralDocument(_p: FormState, fd: FormData): Promise<FormState> {
  const file = fd.get('arquivo');
  const tags = text(fd, 'tags')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const multipart = new FormData();
  multipart.set(
    'dados',
    JSON.stringify({
      kind: text(fd, 'kind'),
      title: text(fd, 'title'),
      description: orNull(fd, 'description'),
      documentNumber: orNull(fd, 'documentNumber'),
      processNumber: orNull(fd, 'processNumber'),
      documentDate: orNull(fd, 'documentDate'),
      validUntil: orNull(fd, 'validUntil'),
      categoryId: orNull(fd, 'categoryId'),
      tags,
      accessLevel: text(fd, 'accessLevel') || 'interno',
      accessBasis: orNull(fd, 'accessBasis'),
    }),
  );
  if (file instanceof File && file.size > 0) multipart.set('arquivo', file, file.name);
  let created: { documentId: string };
  try {
    created = await api<{ documentId: string }>('/v1/general-documents', {
      method: 'POST',
      body: multipart,
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/documentos');
  redirect(`/documentos/${created.documentId}?ok=incluido`);
}
