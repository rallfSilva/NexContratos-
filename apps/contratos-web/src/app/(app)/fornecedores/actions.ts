'use server';

import type { SupplierInput } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const text = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v : '');

export async function createSupplier(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const body: SupplierInput = {
    personType: text(formData.get('personType')) === 'pf' ? 'pf' : 'pj',
    document: text(formData.get('document')),
    name: text(formData.get('name')),
    tradeName: text(formData.get('tradeName')),
    email: text(formData.get('email')),
    phone: text(formData.get('phone')),
    city: text(formData.get('city')),
    uf: text(formData.get('uf')),
    notes: text(formData.get('notes')),
  };
  let id: string;
  try {
    ({ id } = await api<{ id: string }>('/v1/suppliers', {
      method: 'POST',
      body: JSON.stringify(body),
    }));
  } catch (error) {
    return stateFromError(error, values);
  }
  revalidatePath('/fornecedores');
  redirect(`/fornecedores/${id}?ok=criado`);
}

export async function updateSupplier(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const id = text(formData.get('id'));
  try {
    await api(`/v1/suppliers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: text(formData.get('name')),
        tradeName: text(formData.get('tradeName')),
        email: text(formData.get('email')),
        phone: text(formData.get('phone')),
        city: text(formData.get('city')),
        uf: text(formData.get('uf')),
        notes: text(formData.get('notes')),
        status: text(formData.get('status')) === 'inactive' ? 'inactive' : 'active',
      }),
    });
  } catch (error) {
    return stateFromError(error, values);
  }
  revalidatePath(`/fornecedores/${id}`);
  redirect(`/fornecedores/${id}?ok=salvo`);
}
