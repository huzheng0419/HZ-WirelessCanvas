import tsParser from '@typescript-eslint/parser';

export default [
  {
    files: ['src/**/*.{js,jsx,ts,tsx}', 'backend/src/**/*.js', 'electron/**/*.cjs', 'tools/mcp-canvas/*.cjs'],
    languageOptions: { parser: tsParser },
    rules: {
      'no-debugger': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
    },
  },
];
