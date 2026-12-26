import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['src/api-types.ts', 'node_modules'] },
  ...tseslint.configs.recommended,
  { rules: { '@typescript-eslint/no-explicit-any': 'error' } },
)
