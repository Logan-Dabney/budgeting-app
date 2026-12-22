import js from '@eslint/js';
import globals from 'globals';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';
import { importX, createNodeResolver } from 'eslint-plugin-import-x';

// Which folder of server/src may import which (CONTRIBUTING.md, "Project layout"). One block
// per top-level folder; importing only types (`import type`) is always allowed. index.ts,
// app.ts and wiring.ts build everything and hand it in, so they have no block.
const folder = (name) => `(^|/)${name}/`;
const no = (what, why) => ({ regex: what, allowTypeImports: true, message: why });
const NO = {
  api: no(folder('api'), 'Only index.ts and app.ts use the routes.'),
  domains: no(folder('domains'), 'Only routes, jobs and other domains call the domains.'),
  clients: no(
    folder('clients'),
    'Outside services are built in wiring.ts and handed in; import only their interface (`import type`) from clients/<service>/interfaces/.',
  ),
  jobs: no(folder('jobs'), 'Only index.ts and app.ts run the jobs.'),
  db: no(folder('db'), 'The database parts you use are handed in (wiring.ts); import only their types.'),
  dbAll: no(folder('db'), 'The database code is reached through its parts, handed in.'),
  config: no(folder('config'), 'Pass settings in instead.'),
  express: no('^express$', 'Express stays in api/, app.ts and index.ts.'),
  sdk: no('^(plaid|web-push|@anthropic-ai/sdk)(/|$)', "Outside services' libraries are used only in clients/."),
};
// The bag of every store (`createData`, `dataFor`, type `Data`) is gone for good: buildStores in
// wiring.ts builds each store once, and each part is handed in by name.
const NO_DATA_BAG = [
  {
    selector: 'Identifier[name=/^(createData|dataFor)$/]',
    message: 'The data bag is gone: buildStores (wiring.ts) builds the stores; hand in the ones you use.',
  },
  {
    selector:
      ':matches(TSTypeReference, TSTypeAliasDeclaration, ImportSpecifier) > Identifier[name="Data"]:not(.local)',
    message: 'The data bag is gone: name the stores you use by their interfaces (db/interfaces/).',
  },
];
const importRules = (files, ...patterns) => ({
  files,
  rules: { '@typescript-eslint/no-restricted-imports': ['error', { patterns }] },
});

// Everything the server says goes through the log service, which keeps errors and blanks secrets.
const NO_CONSOLE = {
  files: ['src/**/*.{js,ts}'],
  ignores: ['src/domains/logging/log-service.ts'],
  rules: { 'no-console': 'error' },
};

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
  // No data bag anywhere (src, tests, scripts). The block below repeats these for src/, as a
  // later block's no-restricted-syntax replaces this one's.
  { rules: { 'no-restricted-syntax': ['error', ...NO_DATA_BAG] } },
  // All SQL lives in src/db/ (CONTRIBUTING.md, "Changing the database"): anywhere else in
  // src/, calling prepare() or exec() on the database is refused. Tests and the offline
  // scripts may still use SQL directly.
  {
    files: ['src/**/*.{js,ts}'],
    ignores: ['src/db/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...NO_DATA_BAG,
        {
          selector: 'CallExpression[callee.property.name=/^(prepare|exec)$/][callee.object.name=/^(db|database)$/]',
          message:
            'SQL belongs in server/src/db/: add a method to the store for that table (db/stores/) or a report (db/reports/).',
        },
        {
          selector:
            'CallExpression[callee.property.name=/^(prepare|exec)$/][callee.object.property.name=/^(db|database)$/]',
          message:
            'SQL belongs in server/src/db/: add a method to the store for that table (db/stores/) or a report (db/reports/).',
        },
      ],
    },
  },
  NO_CONSOLE,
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
  // The import rules, by folder (see the table above `export default`).
  importRules(
    ['src/api/*.ts'],
    NO.clients,
    NO.jobs,
    NO.db,
    NO.sdk,
    no('^\\./(?!middleware/)', 'A route file does not import another route file; shared code goes in a domain.'),
  ),
  importRules(
    ['src/api/middleware/**/*.ts'],
    NO.clients,
    NO.jobs,
    NO.db,
    NO.sdk,
    no('^\\.\\./[^/]+$', 'Middleware does not import a route file.'),
  ),
  importRules(['src/domains/**/*.ts'], NO.api, NO.jobs, NO.db, NO.express, NO.sdk),
  importRules(['src/clients/**/*.ts'], NO.api, NO.domains, NO.dbAll, NO.jobs, NO.express),
  // A client's interfaces/ and types/ files hold types only, like utils/: they may name the
  // library's types (import type) but import no code.
  importRules(
    ['src/clients/*/interfaces/**/*.ts', 'src/clients/*/types/**/*.ts'],
    NO.api,
    NO.domains,
    NO.clients,
    NO.jobs,
    NO.dbAll,
    NO.config,
    NO.express,
    NO.sdk,
  ),
  importRules(['src/jobs/**/*.ts'], NO.api, NO.clients, NO.db, NO.express, NO.sdk),
  importRules(['src/db/**/*.ts'], NO.api, NO.domains, NO.clients, NO.jobs, NO.express, NO.sdk),
  importRules(['src/config/**/*.ts'], NO.api, NO.domains, NO.clients, NO.jobs, NO.dbAll, NO.express, NO.sdk),
  importRules(['src/utils/**/*.ts'], NO.api, NO.domains, NO.clients, NO.jobs, NO.dbAll, NO.config, NO.express, NO.sdk),
  // No file in server/src may import one that imports it back (type-only imports don't count).
  {
    files: ['src/**/*.ts'],
    plugins: { 'import-x': importX },
    settings: {
      'import-x/resolver-next': [createNodeResolver({ extensions: ['.ts', '.js'] })],
      'import-x/extensions': ['.ts', '.js'],
      'import-x/parsers': { '@typescript-eslint/parser': ['.ts'] },
    },
    rules: { 'import-x/no-cycle': 'error' },
  },
  prettier,
];
