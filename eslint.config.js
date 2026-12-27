import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import vue from 'eslint-plugin-vue'

export default [
  {
    ignores: [
      'android/**',
      'dist/**',
      'graphify-out/**',
      'logs/**',
      'node_modules/**',
      'playwright-report/**',
      'refs/**',
      'test-results/**',
      'third_party/**',
      'vite-dev.*.log',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...vue.configs['flat/recommended'],
  {
    files: ['src/**/*.{ts,vue}'],
    ignores: ['src/**/*.test.ts', 'src/lib/logger.ts'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: 'CallExpression:matches([callee.property.name=/^(debug|info|warn|error)$/], [callee.object.name="log"][callee.computed=true], [callee.name="createLogger"])[arguments.0.type!="Literal"]',
        message: 'Use a fixed diagnostic label. Pass runtime values only in the filtered context.',
      }],
    },
  },
  {
    files: ['src/**/*.{ts,vue}', '*.ts'],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      parserOptions: {
        parser: tseslint.parser,
        sourceType: 'module',
      },
    },
    rules: {
      'vue/multi-word-component-names': 'off',
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
    },
  },
]
