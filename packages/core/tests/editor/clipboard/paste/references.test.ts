import { expect, test } from 'bun:test'

import { SceneGraph, type NodeType } from '@open-pencil/scene-graph'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'

import { createPastedReferences } from '#core/editor/clipboard/paste/references'
import { pastedTree } from '#core/editor/clipboard/paste/tree'

function pastedAs(type: NodeType, copiedId: string, pastedId: string) {
  const tree = pastedTree(createDefaultNode(() => copiedId, type))
  tree.pastedIds.set(copiedId, pastedId)
  return tree
}

test('a stale override key that matches an id the paste made gives way to the copied layer', () => {
  const instance = pastedAs('INSTANCE', 'copied-instance', 'pasted-instance')
  const layer = pastedAs('RECTANGLE', 'copied-layer', 'pasted-layer')
  instance.root.instanceOverrides.layers.set('copied-layer', new Map([['visible', false]]))
  instance.root.instanceOverrides.layers.set('pasted-layer', new Map([['opacity', 0.5]]))
  const { pastedReferences } = createPastedReferences(new SceneGraph(), [instance, layer], {
    issued: new Set(['pasted-instance', 'pasted-layer']),
    swapProperty: () => false
  })

  const { instanceOverrides } = pastedReferences(instance.root, instance, null)

  expect([...(instanceOverrides?.layers ?? [])]).toEqual([
    ['pasted-layer', new Map([['visible', false]])]
  ])
})
