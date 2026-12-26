import { expect, test } from 'bun:test'

import { withRenumberedIds } from '#fig/record-patch/entry'

import { guid } from '@open-pencil/test-support/fig/guid'

const [SHARED, RECORD, PROPERTY, MODE] = [1, 2, 3, 4].map((id) => guid(id))

const ids = {
  records: new Map([['1:1', RECORD]]),
  properties: new Map([['1:1', PROPERTY]]),
  modes: new Map([['1:1', MODE]])
}

type Id = typeof SHARED

test.each<[string, (id: Id) => object, Id]>([
  [
    'the key of a variant expression',
    (id) => ({ values: [{ key: 'State', guidKey: id }] }),
    PROPERTY
  ],
  ['a property reference', (id) => ({ propRefValue: { defId: id } }), PROPERTY],
  ['a bound property', (id) => ({ componentPropRefs: [{ defID: id }] }), PROPERTY],
  [
    'the value a variant has for a property',
    (id) => ({ variantPropSpecs: [{ propDefId: id }] }),
    PROPERTY
  ],
  ['a property definition', (id) => ({ componentPropDefs: [{ id }] }), PROPERTY],
  [
    "a variant's copy of a property",
    (id) => ({ componentPropDefs: [{ parentPropDefId: id }] }),
    PROPERTY
  ],
  [
    'the default component of a swap property',
    (id) => ({ componentPropDefs: [{ initialValue: { guidValue: id } }] }),
    RECORD
  ],
  ['a mode definition', (id) => ({ variableSetModes: [{ id }] }), MODE],
  ['the mode a mode extends', (id) => ({ variableSetModes: [{ parentModeId: id }] }), MODE],
  ['the mode a layer is set to', (id) => ({ entries: [{ variableModeID: id }] }), MODE],
  ['the mode a click sets', (id) => ({ actions: [{ targetVariableModeID: id }] }), MODE],
  ['the layer a click leads to', (id) => ({ actions: [{ transitionNodeID: id }] }), RECORD],
  ['an interaction', (id) => ({ prototypeInteractions: [{ id }] }), RECORD]
])('%s follows the id of its own kind', (_, named, expected) => {
  expect(withRenumberedIds(named(SHARED), ids)).toEqual(named(expected))
})
