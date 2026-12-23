import { beforeAll, expect, test } from 'bun:test'

import { encodeArchive } from '#core-tests/helpers/fig/archive'
import { savedRecord } from '#core-tests/helpers/fig/saved-records'
import {
  hiddenLayers,
  opened,
  savedBytes,
  savedWhole,
  type Scale
} from '#core-tests/helpers/hidden-variants'
import { isEqual } from 'es-toolkit/predicate'

import { parseFigBuffer } from '@open-pencil/fig'
import {
  symbolDataOf,
  symbolOverridesOf,
  type SymbolOverride
} from '@open-pencil/fig/instance-overrides'
import type { GUID } from '@open-pencil/kiwi/fig'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { expectDefined } from '@open-pencil/test-support/assert'

beforeAll(() => initCodec())

function claimedOpacities(bytes: Uint8Array): number[] {
  return symbolOverridesOf(savedRecord(bytes, 'Placed')).flatMap(({ opacity }) =>
    typeof opacity === 'number' ? [opacity] : []
  )
}

function claimOfOpacity(claims: readonly SymbolOverride[], opacity: number) {
  const claim = expectDefined(claims.find((each) => each.opacity === opacity))
  return { claim, path: claim.guidPath?.guids ?? [] }
}

function withClaims(
  bytes: Uint8Array,
  rewritten: (claims: readonly SymbolOverride[], records: readonly NodeChange[]) => SymbolOverride[]
): Uint8Array {
  const archive = parseFigBuffer(bytes.slice().buffer)
  const placed = expectDefined(archive.nodeChanges.find(({ name }) => name === 'Placed'))
  expectDefined(symbolDataOf(placed)).symbolOverrides = rewritten(
    symbolOverridesOf(placed),
    archive.nodeChanges
  )
  return encodeArchive(archive)
}

function variantGuid(records: readonly NodeChange[], scale: Scale): GUID {
  return expectDefined(records.find(({ name }) => name === `Scale=${scale}`)?.guid)
}

function backgroundGuid(records: readonly NodeChange[], scale: Scale): GUID {
  const variant = variantGuid(records, scale)
  const background = records.find(
    ({ name, parentIndex }) => name === 'Background' && isEqual(parentIndex?.guid, variant)
  )
  return expectDefined(background?.guid)
}

test.each([0, 1])(
  'a claim naming a shared layer as the hidden variant does gives way to the shown one, %d deep',
  async (depth) => {
    const scene = hiddenLayers(depth)
    scene.change('Background', { opacity: 0.5 })
    const bytes = withClaims(await savedBytes(scene), (claims, records) => {
      const { claim, path } = claimOfOpacity(claims, 0.5)
      const twin = [...path.slice(0, -1), backgroundGuid(records, 'loose')]
      return [...claims, { ...claim, opacity: 0.25, guidPath: { guids: twin } }]
    })
    expect(claimedOpacities(bytes)).toEqual([0.5, 0.25])

    const file = await opened(bytes)
    file.show('loose')
    expect(file.layer('Background').opacity).toBe(0.5)
    file.change('Background', { opacity: 0.75 })
    file.show('tight')

    expect(claimedOpacities(await savedWhole(file))).toEqual([0.75])
  }
)

test.each<[string, Scale]>([
  ['the saved variant', 'tight'],
  ['the hidden variant', 'loose']
])('a hidden edit whose path starts at %s is read', async (_name, root) => {
  const scene = hiddenLayers(0)
  scene.show('loose')
  scene.change('Badge', { opacity: 0.5 })
  scene.show('tight')
  const bytes = withClaims(await savedBytes(scene), (claims, records) => {
    const { claim, path } = claimOfOpacity(claims, 0.5)
    const fromRoot = { ...claim, guidPath: { guids: [variantGuid(records, root), ...path] } }
    return claims.map((each) => (each === claim ? fromRoot : each))
  })

  const file = await opened(bytes)
  expect(file.layer('Badge').opacity).toBe(1)
  file.show('loose')

  expect(file.layer('Badge').opacity).toBe(0.5)
})
