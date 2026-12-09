import js from '@eslint/js'
import tseslint from '@typescript-eslint/eslint-plugin'
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript'
import { importX } from 'eslint-plugin-import-x'
import n from 'eslint-plugin-n'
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
    // jose is a devDependency of @atproto/jwk, for its differential tests only.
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
            {
              name: 'jose',
              message:
                'Use @atproto/jwk, with @atproto/jwk-node (Node.js) or @atproto/jwk-webcrypto (elsewhere) for the crypto.',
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
    // The backend conformance suite runs in @atproto/jwk-node's and
    // @atproto/jwk-webcrypto's tests, which must not load jose.
    files: ['packages/oauth/jwk/tests/_conformance.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          // Replaces the options of the block above for this file
          patterns: [testFileImportPattern],
          paths: [
            {
              name: 'jose',
              message:
                'The conformance suite runs in every backend: compare with jose in tests/jose-differential.test.ts instead.',
            },
          ],
        },
      ],
    },
  },
  {
    // The jwk* packages, their tests included, also run on Node 22
    files: ['packages/oauth/jwk*/**'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...['AsyncDisposableStack', 'DisposableStack'].map((name) => ({
          name,
          message: `${name} is a Node 24 global, and the jwk* packages also run on Node 22.`,
        })),
      ],
    },
  },
  {
    // @atproto/jwk-node uses node:crypto's KeyObject API, never WebCrypto,
    // whose types must not reach its declarations either.
    files: ['packages/oauth/jwk-node/src/**'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        // Replaces the options of the block above for these files
        ...['AsyncDisposableStack', 'DisposableStack'].map((name) => ({
          name,
          message: `${name} is a Node 24 global, and the jwk* packages also run on Node 22.`,
        })),
        ...['crypto', 'CryptoKey', 'SubtleCrypto'].map((name) => ({
          name,
          message: `${name} is WebCrypto: use node:crypto's KeyObject API.`,
        })),
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'ImportDeclaration[source.value=/^(node:)?crypto$/] > ImportSpecifier[imported.name=/^(webcrypto|subtle)$/]',
          message: "WebCrypto: use node:crypto's KeyObject API.",
        },
        {
          selector: 'MemberExpression[property.name=/^(webcrypto|subtle)$/]',
          message: "WebCrypto: use node:crypto's KeyObject API.",
        },
        {
          // no-restricted-globals sees neither of these
          selector:
            'MemberExpression[object.name=/^(globalThis|global)$/][property.name=/^(crypto|CryptoKey|SubtleCrypto)$/], TSTypeReference[typeName.name=/^(CryptoKey|CryptoKeyPair|SubtleCrypto)$/]',
          message: "WebCrypto: use node:crypto's KeyObject API.",
        },
        {
          selector: "CallExpression[callee.property.name='toCryptoKey']",
          message:
            "KeyObject#toCryptoKey makes a WebCrypto key: use node:crypto's KeyObject API.",
        },
      ],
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
