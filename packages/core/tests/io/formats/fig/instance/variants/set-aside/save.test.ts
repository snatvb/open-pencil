import { beforeAll, describe, expect, test } from 'bun:test'

import {
  hiddenLayers,
  opened,
  openedAgain,
  savedBytes,
  savedLayerClaims,
  savedWhole,
  shadowOf,
  type HiddenLayers,
  type Scale
} from '#core-tests/helpers/hidden-variants'

import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { swappedInMissingComponent } from '@open-pencil/scene-graph/instances/overrides'

beforeAll(() => initCodec())

const red = { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true } as const

interface KindOfEdit {
  kind: string
  edit: (scene: HiddenLayers) => void
  shown: (scene: HiddenLayers) => unknown
  expected: unknown
}

const edits: KindOfEdit[] = [
  {
    kind: 'opacity',
    edit: ({ change }) => change('Badge', { opacity: 0.3 }),
    shown: ({ layer }) => Math.round(layer('Badge').opacity * 100) / 100,
    expected: 0.3
  },
  {
    kind: 'visibility',
    edit: ({ change }) => change('Badge', { visible: false }),
    shown: ({ layer }) => layer('Badge').visible,
    expected: false
  },
  {
    kind: 'fills',
    edit: ({ change }) => change('Badge', { fills: [structuredClone(red)] }),
    shown: ({ layer }) => layer('Badge').fills.map(({ color }) => color),
    expected: [red.color]
  },
  {
    kind: 'size',
    edit: ({ change }) => change('Badge', { width: 17, height: 9 }),
    shown: ({ layer }) => [layer('Badge').width, layer('Badge').height],
    expected: [17, 9]
  },
  {
    kind: 'corner radius',
    edit: ({ change }) => change('Badge', { cornerRadius: 3 }),
    shown: ({ layer }) => layer('Badge').cornerRadius,
    expected: 3
  },
  {
    kind: 'text',
    edit: ({ change }) => change('Caption', { text: 'Typed', fontSize: 21 }),
    shown: ({ layer }) => [layer('Caption').text, layer('Caption').fontSize],
    expected: ['Typed', 21]
  },
  {
    kind: 'a swap',
    edit: ({ swap }) => swap('Mark', 'Moon'),
    shown: ({ iconComponent }) => iconComponent(),
    expected: 'Moon'
  },
  {
    kind: 'an edit inside a swapped icon',
    edit: ({ swap, change }) => {
      swap('Mark', 'Moon')
      change('Crescent', { opacity: 0.4 })
    },
    shown: ({ iconComponent, layer }) => [
      iconComponent(),
      Math.round(layer('Crescent').opacity * 100) / 100
    ],
    expected: ['Moon', 0.4]
  },
  {
    kind: 'a component property',
    edit: ({ assign }) => assign('Mark', 'Title', 'Night'),
    shown: ({ layer }) => layer('Star title').text,
    expected: 'Night'
  },
  {
    kind: 'a picked mode',
    edit: ({ pickMode }) => pickMode('Mark', 'Dark'),
    shown: ({ pickedMode }) => pickedMode('Mark'),
    expected: 'Dark'
  },
  {
    kind: 'a bound variable',
    edit: ({ bind }) => bind('Badge', 'opacity', 'Fade'),
    shown: ({ boundTo }) => boundTo('Badge', 'opacity'),
    expected: 'Fade'
  },
  {
    kind: 'a bound fill color',
    edit: ({ bind }) => bind('Badge', 'fills/0/color', 'Ink'),
    shown: ({ layer, boundTo }) => [
      boundTo('Badge', 'fills/0/color'),
      layer('Badge').fills[0]?.color
    ],
    expected: ['Ink', { r: 0, g: 0, b: 1, a: 1 }]
  },
  {
    kind: 'a fill in place of a bound one',
    edit: ({ change, unbind }) => {
      unbind('Tag', 'fills/0/color')
      change('Tag', { fills: [structuredClone(red)] })
    },
    shown: ({ layer, boundTo }) => [boundTo('Tag', 'fills/0/color'), layer('Tag').fills[0]?.color],
    expected: [undefined, red.color]
  },
  {
    kind: 'a shadow in place of a bound one',
    edit: ({ change, unbind }) => {
      unbind('Tag', 'effects/0/color')
      change('Tag', { effects: [shadowOf(red.color)] })
    },
    shown: ({ layer, boundTo }) => [
      boundTo('Tag', 'effects/0/color'),
      boundTo('Tag', 'fills/0/color'),
      layer('Tag').effects[0]?.color
    ],
    expected: [undefined, 'Ink', red.color]
  }
]

const SCALES: readonly Scale[] = ['tight', 'loose', 'wide']

function everyEdit(firstScale: number): [string, KindOfEdit, number, Scale][] {
  return edits.flatMap((edit, index) =>
    [0, 1, 2].map((depth): [string, KindOfEdit, number, Scale] => {
      const scale = SCALES[(firstScale + index + depth) % SCALES.length]
      return [`${edit.kind} in ${scale}, ${depth} deep`, edit, depth, scale]
    })
  )
}

const otherThan: Record<Scale, Scale> = { tight: 'loose', loose: 'wide', wide: 'tight' }

describe('an edit in a variant a mode does not show', () => {
  test.each(everyEdit(0))('survives save and reopen: %s', async (_name, kind, depth, scale) => {
    const scene = hiddenLayers(depth)
    scene.show(scale)
    kind.edit(scene)
    expect(kind.shown(scene)).toEqual(kind.expected)
    scene.show(otherThan[scale])

    const reopened = await openedAgain(scene)
    expect(reopened.shownScale()).toBe(otherThan[scale])
    const untouched = hiddenLayers(depth)
    untouched.show(otherThan[scale])
    expect(reopened.look()).toEqual((await openedAgain(untouched)).look())

    reopened.show(scale)
    expect(kind.shown(reopened)).toEqual(kind.expected)
  })

  test.each(everyEdit(1))(
    'survives when saved first as the shown one: %s',
    async (_name, kind, depth, scale) => {
      const scene = hiddenLayers(depth)
      scene.show(scale)
      kind.edit(scene)

      const shown = await openedAgain(scene)
      expect(shown.shownScale()).toBe(scale)
      expect(kind.shown(shown)).toEqual(kind.expected)
      shown.show(otherThan[scale])
      const reopened = await openedAgain(shown)
      reopened.show(scale)

      expect(kind.shown(reopened)).toEqual(kind.expected)
    }
  )

  test.each(everyEdit(2))(
    'survives a save of only the changed records: %s',
    async (_name, kind, depth, scale) => {
      const scene = hiddenLayers(depth)
      scene.show(scale)
      kind.edit(scene)
      scene.show(otherThan[scale])

      const patched = await openedAgain(scene)
      patched.change('Background', { opacity: 0.6 })
      const partial = await savedBytes(patched)
      const whole = await savedWhole(patched)

      for (const bytes of [partial, whole]) {
        const reopened = await opened(bytes)
        expect(reopened.layer('Background').opacity).toBeCloseTo(0.6)
        reopened.show(scale)
        expect(kind.shown(reopened)).toEqual(kind.expected)
      }
    }
  )

  test.each(everyEdit(3))(
    'made in an opened file survives a save of only the changed records: %s',
    async (_name, kind, depth, scale) => {
      const scene = hiddenLayers(depth)
      scene.show(otherThan[scale])
      const file = await openedAgain(scene)
      file.show(scale)
      kind.edit(file)
      file.show(otherThan[scale])

      const reopened = await openedAgain(file)
      expect(reopened.shownScale()).toBe(otherThan[scale])
      reopened.show(scale)

      expect(kind.shown(reopened)).toEqual(kind.expected)
    }
  )

  test.each([0, 1, 2])('keeps a swap to a missing component, %d deep', async (depth) => {
    const scene = hiddenLayers(depth)
    scene.show('loose')
    scene.swapToMissing('Mark')
    scene.show('tight')

    const reopened = await openedAgain(scene)
    reopened.show('loose')

    expect(reopened.layer('Mark').componentId).toBeNull()
    expect(swappedInMissingComponent(reopened.recordedSwap('Mark'))).toEqual({
      sessionID: 99,
      localID: 77
    })
  })

  test('keeps edits of every variant apart, and the shown one as it was', async () => {
    const scene = hiddenLayers(1)
    const opacities: Record<Scale, number> = { tight: 0.25, loose: 0.5, wide: 0.75 }
    for (const scale of ['tight', 'loose', 'wide'] as const) {
      scene.show(scale)
      scene.change('Badge', { opacity: opacities[scale] })
    }
    scene.show('loose')

    const reopened = await openedAgain(scene)
    const shown = (['loose', 'tight', 'wide'] as const).map((scale) => {
      reopened.show(scale)
      return reopened.layer('Badge').opacity
    })

    expect(shown).toEqual([0.5, 0.25, 0.75])
  })

  test('is written the same by a second save, without growing', async () => {
    const scene = hiddenLayers(2)
    for (const scale of ['wide', 'loose', 'tight'] as const) {
      scene.show(scale)
      scene.swap('Mark', 'Moon')
      scene.change('Badge', { opacity: 0.5, width: 12 })
      scene.change('Caption', { text: scale })
    }
    const first = await savedBytes(scene)
    const second = await savedWhole(await opened(first))
    const third = await savedWhole(await opened(second))

    expect(savedLayerClaims(first)).toHaveLength(9)
    expect(savedLayerClaims(second)).toEqual(savedLayerClaims(first))
    expect(savedLayerClaims(third)).toEqual(savedLayerClaims(first))

    const edited = await opened(third)
    edited.editor.updateNodeWithUndo(edited.named('Host').id, { opacity: 0.5 })
    expect(savedLayerClaims(await savedBytes(edited))).toEqual(savedLayerClaims(first))
    edited.editor.updateNodeWithUndo(edited.placed().id, { opacity: 0.5 })
    expect(savedLayerClaims(await savedBytes(edited))).toEqual(savedLayerClaims(first))
  })

  test('can be undone and redone after reopening', async () => {
    const scene = hiddenLayers(1)
    scene.show('loose')
    scene.change('Badge', { opacity: 0.5 })
    scene.show('tight')

    const reopened = await openedAgain(scene)
    reopened.show('loose')
    reopened.change('Badge', { opacity: 0.75 })
    reopened.show('tight')
    for (let step = 0; step < 3; step++) {
      reopened.editor.undo.undo()
    }
    reopened.editor.undo.redo()

    expect([reopened.shownScale(), reopened.layer('Badge').opacity]).toEqual(['loose', 0.5])
    reopened.editor.undo.redo()
    expect(reopened.layer('Badge').opacity).toBe(0.75)
  })

  test('leaves no entry behind for a layer or a variant deleted since', async () => {
    const scene = hiddenLayers(1)
    scene.show('loose')
    scene.change('Badge', { opacity: 0.5 })
    scene.swap('Mark', 'Moon')
    scene.show('wide')
    scene.change('Caption', { text: 'Typed' })
    scene.show('tight')
    scene.graph.deleteNode(scene.named('Badge loose').id)
    scene.graph.deleteNode(scene.named('Scale=wide').id)

    const bytes = await savedBytes(scene)
    const reopened = await opened(bytes)
    reopened.show('loose')

    expect(savedLayerClaims(bytes)).toHaveLength(1)
    expect(reopened.iconComponent()).toBe('Moon')
  })

  test.each([0, 1])(
    'stays with its variant where a duplicate has the same override keys, %d deep',
    async (depth) => {
      const scene = hiddenLayers(depth)
      for (const scale of ['loose', 'wide']) {
        scene.named(`Badge ${scale}`).overrideKey = '70:2'
      }
      scene.show('wide')
      scene.change('Badge', { opacity: 0.75 })
      scene.show('loose')

      const reopened = await openedAgain(scene)
      expect(reopened.layer('Badge').opacity).toBe(1)
      reopened.show('wide')
      expect(reopened.layer('Badge').opacity).toBe(0.75)
    }
  )

  test('is drawn at the scale of its instance', async () => {
    const scene = hiddenLayers(1)
    scene.editor.select([scene.placed().id])
    scene.editor.scaleSelected(2, { x: 0, y: 0 })
    expect(scene.placed().componentScale).toBe(2)
    scene.show('loose')
    scene.change('Caption', { fontSize: 30 })
    scene.change('Badge', { width: 16, strokeWeight: 6 })
    scene.show('tight')

    const reopened = await openedAgain(scene)
    reopened.show('loose')

    expect(reopened.layer('Caption').fontSize).toBe(30)
    expect(reopened.layer('Badge').width).toBe(16)
  })
})
