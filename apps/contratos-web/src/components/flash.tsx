/** Confirmação depois de salvar (vem do redirecionamento da ação). */
export function Flash({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="status"
      className="mb-4 rounded-lg border border-ok-line bg-ok-soft px-3 py-2 text-sm text-ok-fg"
    >
      {message}
    </p>
  );
}
