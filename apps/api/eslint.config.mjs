import { base } from '@nexmind/config/eslint';
import { apiBoundaries } from '@nexmind/config/eslint/boundaries';

export default [
  ...base,
  ...apiBoundaries,
  {
    rules: {
      // Injeção de dependências do NestJS precisa da classe em tempo de execução.
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
];
