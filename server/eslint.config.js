import js from '@eslint/js';
import globals from 'globals';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default [
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node,
    },
    rules: {
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true, caughtErrors: 'none' },
      ],
    },
  },
  // All SQL lives in src/db/ (CONTRIBUTING.md, "Changing the database"): anywhere else in
  // src/, calling prepare() or exec() on the database is refused. Tests and the offline
  // scripts may still use SQL directly.
  {
    files: ['src/**/*.{js,ts}'],
    ignores: ['src/db/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.property.name=/^(prepare|exec)$/][callee.object.name=/^(db|database)$/]',
          message: 'SQL belongs in server/src/db/: add a method to the area (db/data/) or report (db/data/reports/).',
        },
        {
          selector:
            'CallExpression[callee.property.name=/^(prepare|exec)$/][callee.object.property.name=/^(db|database)$/]',
          message: 'SQL belongs in server/src/db/: add a method to the area (db/data/) or report (db/data/reports/).',
        },
      ],
    },
  },
  // TypeScript files: the typescript-eslint parser and its recommended rules.
  ...tseslint.configs.recommended.map((config) => ({ ...config, files: ['**/*.ts'] })),
  {
    files: ['**/*.ts'],
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true, caughtErrors: 'none' },
      ],
    },
  },
  prettier,
];
