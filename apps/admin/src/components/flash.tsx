/** Aviso de resultado das ações (?ok= / ?erro=). */
export function Flash({
  ok,
  erro,
  messages,
}: {
  ok?: string | undefined;
  erro?: string | undefined;
  messages: Record<string, string>;
}) {
  return (
    <>
      {ok && messages[ok] ? (
        <p role="status" className="mb-4 rounded border border-line bg-surface p-3 text-sm">
          {messages[ok]}
        </p>
      ) : null}
      {erro ? (
        <p
          role="alert"
          className="mb-4 rounded border border-line bg-surface p-3 text-sm text-critical-fg"
        >
          {erro}
        </p>
      ) : null}
    </>
  );
}
