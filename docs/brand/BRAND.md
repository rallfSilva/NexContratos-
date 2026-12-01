# Identidade visual NexMind

> Fonte da logo: arquivo vetorial "Logo ralfe.pdf" (CorelDRAW) da pasta do Google Drive "Sistema de Gestão de Contratos", convertido para SVG sem alterar o desenho. O original está em [`source/nexmind-logo-original.pdf`](source/nexmind-logo-original.pdf).

## Logos

| Arquivo | Uso |
|---|---|
| [`nexmind-logo.svg`](nexmind-logo.svg) | Logo completa colorida, sobre fundo claro |
| [`nexmind-logo-dark.svg`](nexmind-logo-dark.svg) | Logo completa com texto branco, sobre fundo escuro ou azul profundo (#1E5470) |
| [`nexmind-logo-mono.svg`](nexmind-logo-mono.svg) | Monocromática (`currentColor`), para impressão, carimbos e marca d'água |
| [`nexmind-symbol.svg`](nexmind-symbol.svg) | Só o símbolo (circuito no círculo), para favicon, ícone de app e sidebar recolhida |
| [`source/nexmind-logo-hero.png`](source/nexmind-logo-hero.png) | Arte com fundo de rede, para tela de login e materiais comerciais |

Na Etapa E os arquivos são copiados para `packages/ui/assets/brand/` e expostos como componentes React (`<NexMindLogo variant="light|dark|mono" />`, `<NexMindSymbol />`). O nome do produto aparece ao lado da logo da empresa: **NexContratos**, com o subtítulo "Gestão inteligente de contratos públicos".

Contraste da marca (decisão de 01/12/2026: a marca nunca pode ficar apagada): o símbolo turquesa só é aplicado sobre branco puro com o texto em #0B1F2A, ou sobre fundos escuros (#0B1F2A, #1E5470) com o texto em branco. Sobre névoa, gelo, celeste ou turquesa, usar a versão mono em #1E5470 ou a versão escura. A tela de login usa a arte com fundo escuro.

Regras: não distorcer, não aplicar sombra ou contorno, manter área de respiro mínima igual à altura do "N" de NEXMIND, tamanho mínimo de 120 px de largura para a logo completa e 24 px para o símbolo.

## Paleta oficial NexMind (tokens em `packages/ui`)

| Token | Hex | Papel | Contraste sobre branco |
|---|---|---|---|
| `brand-deep` | #1E5470 | Navegação, cabeçalhos, destaques, texto de ênfase | 8,21:1 ✓ texto |
| `brand-primary` | #34729C | Botões e ações primárias (texto branco sobre ele: 5,21:1 ✓) | 5,21:1 ✓ texto |
| `brand-sky` | #6CB1DA | Acentos e séries de gráfico | 2,35:1 ✗ não usar como texto ou foco |
| `brand-teal` | #6EC1D1 | Indicadores e anel interno de foco | 2,06:1 ✗ não usar como texto ou foco isolado |
| `brand-mist` | #D1ECFF | Fundos, linha selecionada (texto #1E5470 sobre ele: 6,71:1 ✓) | — |
| `brand-ice` | #CBEAEC | Fundos secundários | — |
| `brand-mark` | #0CC2AC | Exclusivo da logo (decisão T6) | 2,25:1 sobre branco, 7,50:1 sobre #0B1F2A |

Cores de situação, reservadas: verde (regular), âmbar (atenção) e vermelho (crítico), sempre acompanhadas de ícone e texto, nunca só a cor.

### Regras de acessibilidade (WCAG 2.1 AA e eMAG)

- **Foco visível:** anel duplo de 2 px + 2 px. No modo claro, #1E5470 por fora (8,21:1 sobre branco); no modo escuro, a ordem se inverte e o #6EC1D1 fica por fora (8,21:1 sobre #0B1F2A). Assim o anel externo sempre passa de 3:1 contra o fundo.
- Texto sobre fundo claro usa somente `brand-deep`, `brand-primary` ou cinzas com no mínimo 4,5:1.
- Gráficos: séries em celeste ou turquesa recebem rótulo direto ou padrão (hachura), não dependem só da cor.
- Modo escuro: fundo base #0B1F2A, superfícies derivadas de #1E5470; celeste e turquesa passam a ser cores de texto de destaque (7,19:1 e 8,21:1 sobre #0B1F2A).

## Tipografia

Inter (variável), números tabulares (`font-variant-numeric: tabular-nums`) em tabelas financeiras. Escala: 12 · 14 · 16 · 18 · 20 · 24 · 30 · 36 px.
