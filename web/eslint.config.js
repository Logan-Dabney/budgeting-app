import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

// Which folder of web/src may import which (CONTRIBUTING.md, "The web app's layout"). One block per
// folder; importing only types (`import type`) is always allowed. main.tsx and App.tsx put the app
// together, so they have no block.
const folder = (name) => `(^|/)${name}/`;
const no = (what, why) => ({ regex: what, allowTypeImports: true, message: why });
const NO = {
  app: no('(^|/)App\\.tsx$', 'Only main.tsx uses App.tsx; a screen takes what it needs as props.'),
  screens: no(folder('screens'), 'Only App.tsx and other screens use the screens.'),
  components: no(folder('components'), 'Only screens and other components use the components.'),
  hooks: no(folder('hooks'), 'Hooks are for screens and components.'),
  api: no(folder('api'), 'Talking to the server belongs in a screen, or in a sheet that saves something.'),
  constants: no('(^|/)constants\\.ts$', 'Pass the value in instead.'),
  utils: no(folder('utils'), 'utils/ is for screens, components, hooks and api/.'),
};
// The components that save something, so they may call api/ (CONTRIBUTING.md).
const SAVING_COMPONENTS = [
  'src/components/AccountSheet.tsx',
  'src/components/AddPersonSheet.tsx',
  'src/components/AlertsBell.tsx',
  'src/components/BulkEditSheet.tsx',
  'src/components/DebtTermsSheet.tsx',
  'src/components/FundsCard.tsx',
  'src/components/HeldAccountCard.tsx',
  'src/components/ImportSheet.tsx',
  'src/components/OwedCard.tsx',
  'src/components/OwedEditor.tsx',
  'src/components/OwedPartDetail.tsx',
  'src/components/PaybackSection.tsx',
  'src/components/SetPasscodeSheet.tsx',
  'src/components/SettleUpSheet.tsx',
  'src/components/ShareFields.tsx',
  'src/components/SharedCards.tsx',
  'src/components/SharedEntries.tsx',
  'src/components/SimplefinAccountSheet.tsx',
  'src/components/SimplefinLinkSheet.tsx',
  'src/components/SplitEditor.tsx',
];
const importRules = (files, ...patterns) => ({
  files,
  rules: { '@typescript-eslint/no-restricted-imports': ['error', { patterns }] },
});

export default [
  { ignores: ['dist/'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      // The classic hook rules. The newer React Compiler rules in the plugin's
      // recommended set are left off until the app is checked against them.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true, caughtErrors: 'none' },
      ],
    },
  },
  {
    files: ['public/sw.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  // TypeScript files: the typescript-eslint parser and its recommended rules.
  ...tseslint.configs.recommended.map((config) => ({ ...config, files: ['**/*.{ts,tsx}'] })),
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true, caughtErrors: 'none' },
      ],
    },
  },
  // The import rules, by folder (see the table above `export default`).
  importRules(['src/screens/**/*.{ts,tsx}'], NO.app),
  { ...importRules(['src/components/**/*.{ts,tsx}'], NO.app, NO.screens, NO.api), ignores: SAVING_COMPONENTS },
  importRules(SAVING_COMPONENTS, NO.app, NO.screens),
  importRules(['src/hooks/**/*.{ts,tsx}'], NO.app, NO.screens, NO.components),
  importRules(['src/api/**/*.{ts,tsx}'], NO.app, NO.screens, NO.components, NO.hooks),
  importRules(['src/constants.ts'], NO.app, NO.screens, NO.components, NO.hooks, NO.api, NO.utils),
  importRules(['src/utils/**/*.{ts,tsx}'], NO.app, NO.screens, NO.components, NO.hooks, NO.api, NO.constants),
  prettier,
];
