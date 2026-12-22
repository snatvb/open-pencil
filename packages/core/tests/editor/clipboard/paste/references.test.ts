import { expect, test } from 'bun:test'

import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'

import { pastedReferences } from '#core/editor/clipboard/paste/references'

test('a stale override key that matches an id the paste made gives way to the copied layer', () => {
  const instance = createDefaultNode(() => 'copied-instance', 'INSTANCE')
  instance.instanceOverrides.layers.set('copied-layer', new Map([['visible', false]]))
  instance.instanceOverrides.layers.set('pasted-layer', new Map([['opacity', 0.5]]))
  const copiedIds = new Map([
    ['copied-instance', 'pasted-instance'],
    ['copied-layer', 'pasted-layer']
  ])

  const { instanceOverrides } = pastedReferences(instance, copiedIds, {
    node: (id) => copiedIds.get(id) ?? id
  })

  expect([...(instanceOverrides?.layers ?? [])]).toEqual([
    ['pasted-layer', new Map([['visible', false]])]
  ])
})
