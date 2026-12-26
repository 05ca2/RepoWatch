const ts = require('@typescript-eslint/eslint-plugin');
const parser = require('@typescript-eslint/parser');
module.exports = [{ files: ['**/*.ts'], languageOptions: { parser }, plugins: { '@typescript-eslint': ts }, rules: { ...ts.configs.recommended.rules, '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }], '@typescript-eslint/no-explicit-any': 'off' } }];
