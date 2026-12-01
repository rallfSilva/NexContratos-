import boundaries from 'eslint-plugin-boundaries';

/**
 * Fronteiras da API (ADR-001):
 *  - core nunca importa de products;
 *  - um produto não importa outro produto;
 *  - camadas técnicas (infra, common, config) não dependem de domínio.
 */
export const apiBoundaries = [
  {
    files: ['src/**/*.ts'],
    plugins: { boundaries },
    settings: {
      'import/resolver': { node: { extensions: ['.ts', '.tsx', '.js'] } },
      'boundaries/elements': [
        { type: 'core', pattern: 'src/core/*', capture: ['module'] },
        { type: 'product', pattern: 'src/products/*', capture: ['product'] },
        { type: 'infra', pattern: 'src/infra/*' },
        { type: 'common', pattern: 'src/common/*' },
        { type: 'config', pattern: 'src/config/*' },
      ],
    },
    rules: {
      'boundaries/dependencies': [
        'error',
        {
          default: 'allow',
          policies: [
            {
              from: { element: { type: 'core' } },
              disallow: { to: { element: { type: 'product' } } },
              message: 'O Core não pode depender de produtos (ADR-001).',
            },
            {
              from: { element: { type: 'product' } },
              disallow: {
                to: {
                  element: {
                    type: 'product',
                    captured: { product: '!{{ from.element.captured.product }}' },
                  },
                },
              },
              message:
                'Um produto não importa outro produto; use eventos ou serviços do Core (ADR-001).',
            },
            {
              from: { element: { types: ['infra', 'common', 'config'] } },
              disallow: { to: { element: { types: ['core', 'product'] } } },
              message: 'Camadas técnicas não dependem de módulos de domínio (ADR-001).',
            },
          ],
        },
      ],
    },
  },
];
