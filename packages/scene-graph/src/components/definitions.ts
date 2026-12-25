import type { ComponentPropertyDefinition } from '../types'

export const isVariantProperty = ({ type }: ComponentPropertyDefinition) => type === 'VARIANT'

/** Figma orders a set's variant properties apart from its other ones and adds each at the end. */
export function withAddedProperties(
  definitions: readonly ComponentPropertyDefinition[],
  added: readonly ComponentPropertyDefinition[]
): ComponentPropertyDefinition[] {
  const result = [...definitions]
  for (const definition of added) {
    const isVariant = isVariantProperty(definition)
    const lastOfKind = result.findLastIndex((each) => isVariantProperty(each) === isVariant)
    result.splice(lastOfKind + 1, 0, definition)
  }
  return result
}
