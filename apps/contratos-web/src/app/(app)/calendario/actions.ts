'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

export async function createHoliday(_p: FormState, fd: FormData): Promise<FormState> {
  const day = text(fd, 'day');
  try {
    await api('/v1/holidays', {
      method: 'POST',
      body: JSON.stringify({
        day,
        name: text(fd, 'name'),
        scope: text(fd, 'scope'),
        organizationId: orNull(fd, 'organizationId'),
        legalBasis: orNull(fd, 'legalBasis'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/calendario');
  redirect(`/calendario?ano=${day.slice(0, 4)}&ok=incluido`);
}

export async function toggleHoliday(_p: FormState, fd: FormData): Promise<FormState> {
  try {
    await api(`/v1/holidays/${encodeURIComponent(text(fd, 'id'))}`, {
      method: 'PATCH',
      body: JSON.stringify({ active: text(fd, 'active') === 'true' }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/calendario');
  redirect(`/calendario?ano=${text(fd, 'year')}&ok=alterado`);
}
