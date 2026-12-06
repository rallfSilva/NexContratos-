/**
 * Proteção contra injeção de fórmula (CSV/XLSX): texto que começa com `=`, `+`, `-`, `@`,
 * tabulação ou retorno de carro é tratado como fórmula por planilhas ao abrir um CSV, e por
 * algumas ao editar a célula. Prefixa um apóstrofo, como recomenda a OWASP. Valores só
 * numéricos (ex.: "-12,50", "+55 95 3200-0000") ficam como estão, pois não executam nada.
 */
export function neutralizeFormula(value: string): string {
  if (!/^[=+\-@\t\r]/.test(value)) return value;
  if (/^[-+]?[\d.,\s()/-]+$/.test(value)) return value;
  return `'${value}`;
}
