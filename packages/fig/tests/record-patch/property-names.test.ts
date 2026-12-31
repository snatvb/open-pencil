import { describe, expect, test } from 'bun:test'

import { record } from '#fig-tests/helpers/records'
import { patchFigRecords } from '#fig/record-patch/index'

import { guid } from '@open-pencil/test-support/fig/guid'

const ARCHIVE = [
  record(0, null, { type: 'DOCUMENT' }),
  record(1, 0, { type: 'CANVAS' }),
  record(2, 1)
]

describe('renaming the properties archive records name', () => {
  test('renames only the property ids a record names wrongly', () => {
    const bindings = (glow: number) => ({
      componentPropRefs: [
        { defID: guid(glow), componentPropNodeField: 'VISIBLE' },
        { defID: guid(22), componentPropNodeField: 'OVERRIDDEN_SYMBOL_ID', isDeleted: true }
      ],
      parameterConsumptionMap: {
        entries: [
          {
            variableField: 'VISIBLE',
            variableData: { value: { propRefValue: { defId: guid(glow) } }, dataType: 'PROP_REF' }
          },
          { variableField: 'VARIANT_PROPERTIES', variableData: { dataType: 'EXPRESSION' } }
        ]
      }
    })
    const [wrong, right] = [record(3, 2, bindings(10)), record(4, 2, bindings(20))]
    const ids = new Map([['1:10', guid(20)]])
    const result = patchFigRecords([...ARCHIVE, wrong, right], {
      records: [],
      fields: [{ guid: guid(3), set: { opacity: 0.5 }, unset: [] }],
      propertyRenames: [
        { guid: guid(3), references: ids },
        { guid: guid(4), references: ids }
      ],
      removed: [],
      replaceVariables: false
    })
    expect(result[3]).toEqual(record(3, 2, { ...bindings(20), opacity: 0.5 }))
    expect(result[4]).toBe(right)
  })

  test('renames a property in the record the reader takes of two with one GUID', () => {
    const naming = (id: number) => ({ componentPropRefs: [{ defID: guid(id) }] })
    const [misplaced, current] = [record(3, 1, naming(10)), record(3, 2, naming(10))]
    const result = patchFigRecords([...ARCHIVE, misplaced, current], {
      records: [],
      propertyRenames: [{ guid: guid(3), references: new Map([['1:10', guid(20)]]) }],
      removed: [],
      replaceVariables: false
    })
    expect(result.slice(3)).toEqual([record(3, 2, naming(20))])
  })

  test('renames what an instance assigns apart from what it refers to', () => {
    const bindings = (reference: number, assignment: number) => ({
      componentPropRefs: [{ defID: guid(reference), componentPropNodeField: 'VISIBLE' }],
      componentPropAssignments: [
        { defID: guid(assignment), value: { boolValue: false } },
        { defID: guid(22), value: { boolValue: true } }
      ]
    })
    const result = patchFigRecords([...ARCHIVE, record(3, 2, bindings(10, 10))], {
      records: [],
      propertyRenames: [{ guid: guid(3), assignments: new Map([['1:10', guid(20)]]) }],
      removed: [],
      replaceVariables: false
    })
    expect(result[3]).toEqual(record(3, 2, bindings(10, 20)))
  })
})
