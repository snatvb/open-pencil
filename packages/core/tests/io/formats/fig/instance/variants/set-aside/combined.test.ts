import { beforeAll, describe, expect, test } from 'bun:test'

import {
  hiddenLayers,
  opened,
  savedBytes,
  savedWhole,
  sceneOf,
  type HiddenLayers,
  type Scale
} from '#core-tests/helpers/hidden-variants'

import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { shownMissingComponentId } from '@open-pencil/scene-graph/instances'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditor } from '#core/editor'

beforeAll(() => initCodec())

function editEveryVariant(scene: HiddenLayers): void {
  scene.show('loose')
  scene.change('Badge', { opacity: 0.5 })
  scene.swapToMissing('Mark')
  scene.show('wide')
  scene.change('Caption', { text: 'Typed' })
  scene.swap('Mark', 'Moon')
  scene.show('tight')
  scene.change('Badge', { opacity: 0.25 })
}

function markIn(scene: HiddenLayers) {
  const mark = scene.layer('Mark')
  return (
    shownMissingComponentId(scene.graph, mark) ?? scene.graph.getNode(mark.componentId ?? '')?.name
  )
}

function shownFor(scene: HiddenLayers, mode: Scale) {
  scene.show(mode)
  return {
    scale: scene.shownScale(),
    badge: scene.layer('Badge').opacity,
    caption: scene.layer('Caption').text,
    mark: markIn(scene)
  }
}

function shownInEveryMode(scene: HiddenLayers) {
  const loose = shownFor(scene, 'loose')
  const wide = shownFor(scene, 'wide')
  return { loose, wide, tight: shownFor(scene, 'tight') }
}

type Shown = ReturnType<typeof shownFor>
type ShownByMode = ReturnType<typeof shownInEveryMode>

const LIBRARY_COMPONENT = { sessionID: 99, localID: 77 }
const TIGHT = { scale: 'tight', badge: 0.25, caption: 'Default', mark: 'Star' } satisfies Shown
const LOOSE = {
  scale: 'loose',
  badge: 0.5,
  caption: 'Default',
  mark: LIBRARY_COMPONENT
} satisfies Shown
const WIDE = { scale: 'wide', badge: 1, caption: 'Typed', mark: 'Moon' } satisfies Shown
const EDITED = { loose: LOOSE, wide: WIDE, tight: TIGHT }

type Save = (scene: HiddenLayers) => Promise<Uint8Array>

async function expectThroughSaves(scene: HiddenLayers, save: Save, expected: ShownByMode) {
  expect(shownInEveryMode(scene)).toEqual(expected)
  let current = scene
  for (let count = 0; count < 3; count++) {
    current = await opened(await save(current))
    expect(shownInEveryMode(current)).toEqual(expected)
  }
}

async function pasted(scene: HiddenLayers, names: readonly string[]): Promise<HiddenLayers> {
  scene.editor.select(names.map((name) => scene.named(name).id))
  const { snapshot } = await scene.editor.prepareCopy()
  const target = createEditor({ graph: new SceneGraph() })
  await target.pasteSnapshot(expectDefined(snapshot))
  return sceneOf(target)
}

const saves: Array<[string, Save]> = [
  ['saves', savedBytes],
  ['full saves', savedWhole]
]
const cases = [0, 1, 2].flatMap((depth) =>
  saves.map(([name, save]) => [depth, name, save] as const)
)

describe.each(cases)(
  'an instance %d deep, edited in every variant, over three %s',
  (depth, _, save) => {
    const cards = Array.from({ length: depth }, (_card, index) => `Card ${index + 1}`)
    const document = ['Star', 'Moon', 'Chip', ...cards, 'Host']

    test('keeps a missing component swapped into a hidden variant', async () => {
      const scene = hiddenLayers(depth)
      editEveryVariant(scene)
      await expectThroughSaves(scene, save, EDITED)
    })

    test.each([
      ['set first', document],
      ['instance first', document.toReversed()],
      ['only the set', ['Chip', 'Host']]
    ])('keeps everything when pasted into a new document with %s', async (_order, names) => {
      const scene = hiddenLayers(depth)
      editEveryVariant(scene)
      await expectThroughSaves(await pasted(scene, names), save, EDITED)
    })

    test.each<[Scale, ShownByMode]>([
      ['tight', { loose: TIGHT, wide: TIGHT, tight: TIGHT }],
      ['loose', { ...EDITED, loose: TIGHT }],
      ['wide', { ...EDITED, wide: LOOSE }]
    ])('keeps what is left when its %s variant is removed', async (removed, expected) => {
      const scene = hiddenLayers(depth)
      editEveryVariant(scene)
      scene.editor.select([scene.named(`Scale=${removed}`).id])
      scene.editor.deleteSelected()
      await expectThroughSaves(scene, save, expected)
    })
  }
)
