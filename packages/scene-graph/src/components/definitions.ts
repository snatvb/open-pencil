import type { SceneGraph } from '../graph'
import type { ComponentPropertyDefinition } from '../types'

export const isVariantProperty = ({ type }: ComponentPropertyDefinition) => type === 'VARIANT'

/** Up to 0.16 OpenPencil kept a set's boolean, text, and swap properties on its variants. */
export function definesPropertiesOnVariants(graph: SceneGraph, setId: string): boolean {
  return graph
    .getChildren(setId)
    .some(
      ({ type, componentPropertyDefinitions }) =>
        type === 'COMPONENT' &&
        componentPropertyDefinitions.some((definition) => !isVariantProperty(definition))
    )
}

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
