'use client';

import { Button } from '@nexmind/ui';
import { useActionState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

/** Pede o PDF da minuta com o modelo e o tipo escolhidos na prévia. */
export function DraftRequestForm({
  action,
  hidden,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  hidden: Record<string, string>;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-2">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <FormMessage
        message={
          state.fieldErrors && Object.keys(state.fieldErrors).length
            ? Object.values(state.fieldErrors)[0]
            : state.message
        }
      />
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? 'Enviando…' : 'Gerar PDF da minuta'}
      </Button>
    </form>
  );
}
