/** Hardware field editor; it edits a draft and does not own document persistence. */
export interface RecipeTypeTraitEditorProps {
  value: unknown
  onChange: (value: unknown) => void
}
