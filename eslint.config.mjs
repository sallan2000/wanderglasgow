import parser from '@typescript-eslint/parser';

export default [
  {
    files: ['artifacts/*/src/**/*.{ts,tsx}', 'lib/*/src/**/*.ts', 'scripts/src/**/*.ts'],
    languageOptions: { parser },
    rules: {
      'no-constant-condition': ['error', { checkLoops: false }],
      'no-debugger': 'error',
      'no-duplicate-case': 'error',
      'no-fallthrough': 'error',
      'no-unsafe-finally': 'error',
      'no-unsafe-optional-chaining': 'error',
      'no-unreachable': 'error',
      'no-self-assign': 'error',
      'no-async-promise-executor': 'error',
    },
  },
];
