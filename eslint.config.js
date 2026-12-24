import js from '@eslint/js'
import tseslint from '@typescript-eslint/eslint-plugin'
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript'
import { importX } from 'eslint-plugin-import-x'
import n from 'eslint-plugin-n'
import nodeSecurity from 'eslint-plugin-node-security'
import prettierRecommended from 'eslint-plugin-prettier/recommended'
import globals from 'globals'

// Test code that imports a collected test file (one without the `_` prefix
// that keeps it out of vitest's collection) registers its tests again.
const testFileImportPattern = {
  regex: '(^|/)[^_/][^/]*\\.test(\\.[cm]?[jt]s)?$',
  message:
    'Importing a collected test file runs its tests again: move what both files need into a `_<name>.test.ts` helper.',
}

export default [
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '.claude/worktrees/**',

      // buf
      'packages/bsky/src/proto/**',
      'packages/bsync/src/proto/**',

      // codegen
      'packages/api/src/client/**',

      // @atproto/lex
      'packages/lexicon-resolver/src/lexicons/**',
      'packages/lex/*/src/lexicons/**',
      'packages/lex/*/tests/lexicons/**',
      'packages/oauth/oauth-client-browser-example/src/lexicons/**',
      'packages/pds/src/lexicons/**',
      'packages/bsky/src/lexicons/**',
      'packages/ozone/src/lexicons/**',
      'packages/sync/src/lexicons/**',

      // others
      'packages/api/src/moderation/const/labels.ts',
      'packages/oauth/*/src/locales/*/messages.ts',
      'packages/oauth/oauth-client-expo/android/build/**',
    ],
  },
  {
    files: ['**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
  },
  js.configs.recommended,
  {
    rules: {
      'no-var': 'error',
      'prefer-const': 'warn',
      'no-misleading-character-class': 'warn',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  prettierRecommended,
  {
    plugins: { n },
    rules: {
      'n/global-require': 'error',
      'n/no-extraneous-import': 'error',
      'n/prefer-node-protocol': 'error',
      // @NOTE eslint-plugin-n's copy of `no-restricted-imports`, which no other
      // block sets: blocks setting the same rule replace each other's options.
      'n/no-restricted-import': [
        'error',
        [
          {
            name: 'get-port',
            message:
              "Another process can bind the port before the server does: listen on port 0, or, for a server configured with its own URL, take over the socket of @atproto/dev-env's ReservedPort.",
          },
        ],
      ],
    },
  },
  {
    // A short, explicit set of eslint-plugin-node-security rules, each clean on
    // the current code. Not the plugin's `recommended` preset.
    plugins: { 'node-security': nodeSecurity },
    rules: {
      'node-security/detect-eval-with-expression': 'error',
      'node-security/no-shell-injection': 'error',
      'node-security/no-ssrf': 'error',
      'node-security/no-weak-hash-algorithm': 'error',
      'node-security/no-weak-cipher-algorithm': 'error',
      'node-security/no-ecb-mode': 'error',
      'node-security/no-self-signed-certs': 'error',
      'node-security/no-zip-slip': 'error',
      'node-security/no-unbounded-decompression': 'error',
      'node-security/no-unsafe-buffer-alloc': 'error',
    },
  },
  {
    // Scoped to the package where #6042 fixed a non-constant-time secret
    // comparison.
    files: ['packages/pds/**/*.ts'],
    rules: {
      'node-security/no-timing-unsafe-compare': 'error',
    },
  },
  importX.flatConfigs.recommended,
  importX.flatConfigs.typescript,
  {
    settings: {
      node: { version: '>=22' },
      'import-x/internal-regex': '^@atproto(?:-labs)?/',
      'import-x/parsers': { '@typescript-eslint/parser': ['.ts', '.tsx'] },
      'import-x/resolver-next': createTypeScriptImportResolver(),
    },
    rules: {
      'import-x/extensions': ['off', 'ignorePackages'],
      'import-x/export': 'off',
      'import-x/namespace': 'off',
      'import-x/no-deprecated': 'off',
      'import-x/no-absolute-path': 'error',
      'import-x/no-dynamic-require': 'error',
      'import-x/no-self-import': 'error',
      'import-x/order': [
        'error',
        {
          named: true,
          distinctGroup: true,
          alphabetize: { order: 'asc' },
          'newlines-between': 'never',
          pathGroups: [
            { pattern: '#/**', group: 'parent', position: 'before' },
          ],
          groups: [
            'builtin',
            'external',
            'internal',
            'parent',
            ['index', 'sibling'],
            'object',
          ],
        },
      ],
    },
  },
  ...tseslint.configs['flat/recommended'],
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_|^err$|^error$',
          ignoreRestSiblings: true,
        },
      ],
      '@typescript-eslint/ban-ts-comment': 'off',
      '@typescript-eslint/no-empty-interface': 'off',
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-empty-function': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-namespace': [
        'error',
        {
          allowDeclarations: true,
          allowDefinitionFiles: true,
        },
      ],
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: {
      globals: globals.commonjs,
    },
  },
  {
    files: [
      '**/vite.config.js',
      'packages/dev-env/bin.js',
      'packages/lex-cli/bin.js',
      'packages/lex/*/scripts/*.js',
      'packages/pds/scripts/*.js',
      'scripts/*.mjs',
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['**/*.js', '**/*.cjs', '**/*.cts'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    // @atproto/lex depends on the codegen tooling its `lex` CLI needs, which
    // services must not ship. Packages only depend on it to run `lex` or in
    // tests, so their production code imports the packages it re-exports.
    files: ['packages/**/src/**/*.ts'],
    ignores: [
      '**/*.test.ts',
      'packages/lex/lex/**',
      'packages/oauth/oauth-client-browser-example/**',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@atproto/lex',
              message:
                'Import from the @atproto/lex-* package that re-exports it (lex-client, lex-schema, lex-data, lex-json, lex-cbor, etc.), and depend on it instead.',
            },
          ],
        },
      ],
    },
  },
  {
    // Vitest reads a fixture's dependencies from the destructuring of its first
    // parameter, so a fixture without any destructures an empty object.
    files: [
      '**/*.test.ts',
      '**/tests/**/*.ts',
      'packages/{dev-env,dev-infra}/src/fixtures.ts',
    ],
    rules: {
      'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }],
    },
  },
  {
    files: ['**/*.test.ts', '**/tests/**/*.ts'],
    rules: {
      'n/no-extraneous-import': [
        'error',
        { allowModules: ['@atproto/dev-env', '@atproto/dev-infra'] },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_|^err$|^error$',
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    files: ['**/*.test.ts', '**/tests/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [testFileImportPattern] }],
    },
  },
  {
    // Integration tests take their network and other file-level state from
    // the fixtures of their package's tests/_fixtures.ts, which vitest creates
    // on first use and closes with the file, on a database of the file's own.
    files: ['packages/{bsky,bsync,ozone,pds}/tests/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          // Replaces the options of the block above for these files
          patterns: [testFileImportPattern],
          paths: [
            {
              name: 'vitest',
              importNames: ['beforeAll', 'afterAll'],
              message:
                "Set the file up in fixtures (tests/_fixtures.ts), or use the extended test's hooks (it.beforeAll), which see them.",
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.object.name='TestNetwork'][callee.property.name='create']",
          message:
            'Take the network from the fixtures of tests/_fixtures.ts (networkTest, createNetwork, …), which give it a database of its own.',
        },
        {
          selector: "CallExpression[callee.property.name='override']",
          message:
            "Extend the test at the file's top level instead: with isolate: false, an override leaks into the worker's later files.",
        },
      ],
    },
  },
  {
    // @atproto/dev-env, and its fixtures, resolve from
    // the repo root in every package, so these two blocks are what keep them
    // in the service packages' integration tests. They use typescript-eslint's
    // copy of `no-restricted-imports`, so that their options don't replace the
    // @atproto/lex restriction above.
    files: ['**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
    ignores: ['packages/{bsky,bsync,ozone,pds,dev-env,dev-infra}/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: ['@atproto/dev-env', '@atproto/dev-env/fixtures'].map(
            (name) => ({
              name,
              message: `Only the service packages (bsky, bsync, ozone, pds) test with ${name}: stub the server instead, and test PDS behavior in packages/pds.`,
            }),
          ),
        },
      ],
    },
  },
  {
    // Only services packages's integration tests use `@atproto/dev-env`. Unit
    // tests and other packages (libraries) should mock or stub what they need.
    files: ['packages/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
    ignores: ['packages/{bsky,bsync,ozone,pds}/tests/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: ['@atproto/dev-env', '@atproto/dev-env/fixtures'].map(
            (name) => ({
              name,
              message: `Only ./tests suites use ${name}: production code never does, and a colocated test stubs what it needs or moves to ./tests.`,
            }),
          ),
        },
      ],
    },
  },
]
