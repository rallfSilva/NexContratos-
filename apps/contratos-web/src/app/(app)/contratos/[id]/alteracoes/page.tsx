import { redirect } from 'next/navigation';

/** Atalho dos alertas das alterações: abre a aba Alterações do contrato. */
export default async function ContractChangesShortcut({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/contratos/${encodeURIComponent(id)}?aba=alteracoes`);
}
