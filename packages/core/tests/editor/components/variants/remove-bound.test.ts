import { expect, test } from 'bun:test'

import { boundChip } from '#core-tests/helpers/bound-variants'

import { getNodeOrThrow } from '@open-pencil/test-support/assert'

test('removing a variant an instance shows only through a variable keeps it aside', () => {
  const { editor, graph, chip, loose, roomy, background, setMode } = boundChip()
  setMode(roomy)
  expect(getNodeOrThrow(graph, chip.id).componentId).toBe(loose.id)

  expect(editor.removeVariant(loose.id)).toBe(true)

  const kept = getNodeOrThrow(graph, loose.id)
  expect(graph.getNode(kept.parentId ?? '')?.internalOnly).toBe(true)
  expect(getNodeOrThrow(graph, chip.id).componentId).toBe(loose.id)
  expect(background().width).toBe(80)
})
