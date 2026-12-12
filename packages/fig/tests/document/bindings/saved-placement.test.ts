import { expect, test } from 'bun:test'

import { materializeDocument } from '#fig/document/materialize'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guid } from '@open-pencil/test-support/fig/guid'

function labelUnderBoundBox(
  saved: (box: number, label: number) => NodeChange['derivedSymbolData']
) {
  const [sizes, regular, compact, height, card, box, label, outer] = [3, 10, 11, 4, 5, 6, 7, 8]
  const at = (y: number) => ({ m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: y })
  const under = (parent: number, position: string) => ({
    parentIndex: { guid: guid(parent), position }
  })
  const changes = [
    { guid: guid(1), type: 'DOCUMENT' },
    { guid: guid(2), type: 'CANVAS', ...under(1, '!') },
    {
      guid: guid(sizes),
      type: 'VARIABLE_SET',
      variableSetModes: [
        { id: guid(regular), name: 'Regular', sortPosition: 'a' },
        { id: guid(compact), name: 'Compact', sortPosition: 'b' }
      ]
    },
    {
      guid: guid(height),
      type: 'VARIABLE',
      variableResolvedType: 'FLOAT',
      variableSetID: { guid: guid(sizes) },
      variableDataValues: {
        entries: [
          [regular, 24],
          [compact, 20]
        ].map(([mode, value]) => ({
          modeID: guid(mode),
          variableData: { dataType: 'FLOAT', value: { floatValue: value } }
        }))
      }
    },
    { guid: guid(card), type: 'SYMBOL', size: { x: 24, y: 24 }, ...under(2, 'a') },
    {
      guid: guid(box),
      type: 'FRAME',
      size: { x: 24, y: 24 },
      transform: at(0),
      ...under(card, 'a'),
      variableConsumptionMap: {
        entries: [
          {
            variableField: 'HEIGHT',
            variableData: { dataType: 'ALIAS', value: { alias: { guid: guid(height) } } }
          }
        ]
      }
    },
    {
      guid: guid(label),
      type: 'ROUNDED_RECTANGLE',
      size: { x: 24, y: 10 },
      transform: at(14),
      horizontalConstraint: 'STRETCH',
      verticalConstraint: 'MAX',
      ...under(box, 'a')
    },
    {
      guid: guid(outer),
      type: 'INSTANCE',
      size: { x: 24, y: 24 },
      transform: at(0),
      ...under(2, 'b'),
      symbolData: { symbolID: guid(card), symbolOverrides: [] },
      variableModeBySetMap: {
        entries: [{ variableSetID: { guid: guid(sizes) }, variableModeID: guid(compact) }]
      },
      derivedSymbolData: saved(box, label)
    }
  ] as NodeChange[]
  const { graph, sources } = materializeDocument(changes, [], { derivedBounds: true })
  const [placedBox] = graph.getChildren(sources.get(`1:${outer}`) ?? '')
  const [placedLabel] = graph.getChildren(placedBox.id)
  return { box: placedBox, label: placedLabel }
}

const LABEL_SAVED_AT_10 = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 10 }

test('a bound height that resizes a layer leaves a child where Figma saved its position alone', () => {
  // Figma saves only what changed: the label kept its width, so its position alone.
  const { box, label } = labelUnderBoundBox((boxId, labelId) => [
    { guidPath: { guids: [guid(boxId), guid(labelId)] }, transform: LABEL_SAVED_AT_10 }
  ])
  expect(box.height).toBe(20)
  expect(label).toMatchObject({ y: 10, width: 24, height: 10 })
})

test('a size-only record after a saved position keeps the child where Figma saved it', () => {
  const { label } = labelUnderBoundBox((boxId, labelId) => {
    const guidPath = { guids: [guid(boxId), guid(labelId)] }
    return [
      { guidPath, transform: LABEL_SAVED_AT_10 },
      { guidPath, size: { x: 24, y: 10 } }
    ]
  })
  expect(label).toMatchObject({ y: 10, width: 24, height: 10 })
})
