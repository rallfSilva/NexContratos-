import type { PortalMe } from '@nexmind/contracts';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { auth } from '@/lib/auth';
import { deniedPath } from '@/lib/denied';
import { recordSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

/**
 * Logo depois do login: com uma só conta, fixa o órgão e registra a entrada; com mais de uma,
 * leva à escolha do órgão (que registra a entrada).
 */
export async function GET() {
  let me: PortalMe;
  try {
    me = await api<PortalMe>('/v1/portal/me', {}, { noTenant: true });
  } catch (error) {
    redirect(deniedPath(error));
  }
  if (me.accounts.length !== 1) redirect('/orgao?entrada=1');
  await auth.setTenant(me.accounts[0]!.tenantSlug);
  const status = await recordSession('login');
  if (status === 403) redirect('/acesso-negado?motivo=suspensa');
  if (status === 503) redirect('/acesso-negado?motivo=desligado');
  redirect('/');
}
