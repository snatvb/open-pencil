import { beforeAll, describe, expect, test } from 'bun:test'

import {
  hiddenLayers,
  opened,
  openedAgain,
  savedLayerClaims,
  savedWhole,
  sceneOf,
  type HiddenLayers
} from '#core-tests/helpers/hidden-variants'

import {
  createLibraryRevision,
  materializeLibraryAsset,
  updateLibraryDefinitions
} from '@open-pencil/core/library'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditor } from '#core/editor'

beforeAll(() => initCodec())

function editEveryVariant(scene: HiddenLayers): void {
  scene.show('loose')
  scene.change('Badge', { opacity: 0.5 })
  scene.swap('Mark', 'Moon')
  scene.show('wide')
  scene.change('Caption', { text: 'Typed' })
  scene.show('tight')
  scene.change('Badge', { opacity: 0.25 })
}

function editsOf(scene: HiddenLayers) {
  scene.show('loose')
  const loose = [scene.layer('Badge').opacity, scene.iconComponent()]
  scene.show('wide')
  const wide = scene.layer('Caption').text
  scene.show('tight')
  return { loose, wide, tight: scene.layer('Badge').opacity }
}

const EDITS = { loose: [0.5, 'Moon'], wide: 'Typed', tight: 0.25 }

async function pasted(scene: HiddenLayers, names: readonly string[]): Promise<HiddenLayers> {
  scene.editor.select(names.map((name) => scene.named(name).id))
  const copy = await scene.editor.prepareCopy()
  const target = createEditor({ graph: new SceneGraph() })
  await target.pasteSnapshot(expectDefined(copy.snapshot))
  return sceneOf(target)
}

describe('edits in hidden variants of a pasted instance', () => {
  test.each([0, 1, 2])('come to another document with its set, %d deep', async (depth) => {
    const scene = hiddenLayers(depth)
    editEveryVariant(scene)
    const cards = Array.from({ length: depth }, (_, index) => `Card ${index + 1}`)

    const target = await pasted(scene, ['Star', 'Moon', 'Chip', ...cards, 'Host'])

    expect(editsOf(target)).toEqual(EDITS)
  })

  test.each([0, 1, 2])('are saved with a copy in the same document, %d deep', async (depth) => {
    const scene = hiddenLayers(depth)
    editEveryVariant(scene)
    const original = scene.named('Host')
    scene.editor.select([original.id])
    const copy = await scene.editor.prepareCopy()
    scene.editor.clearSelection()
    await scene.editor.pasteSnapshot(expectDefined(copy.snapshot))
    scene.graph.deleteNode(original.id)

    expect(editsOf(await openedAgain(scene))).toEqual(EDITS)
  })

  test.each([0, 1, 2])('stay behind with a set left behind, %d deep', async (depth) => {
    const scene = hiddenLayers(depth)
    editEveryVariant(scene)
    const target = await pasted(scene, ['Host'])
    const onlyShown = hiddenLayers(depth)
    onlyShown.change('Badge', { opacity: 0.25 })
    const expected = await pasted(onlyShown, ['Host'])

    const bytes = await savedWhole(target)
    const reopened = await opened(bytes)

    expect(reopened.look()).toEqual((await openedAgain(expected)).look())
    expect(savedLayerClaims(await savedWhole(reopened))).toEqual(savedLayerClaims(bytes))
  })
})

const LIBRARY = { libraryId: 'chips', name: 'Chips' }

function chipLibrary() {
  const scene = hiddenLayers(0)
  for (const name of ['Chip', 'Star', 'Moon']) {
    scene.graph.updateNode(scene.named(name).id, { componentKey: name.toLowerCase() })
  }
  return scene
}

function consumerOf(graph: SceneGraph): HiddenLayers {
  const editor = createEditor({ graph })
  const density = graph.createCollection('Density')
  graph.renameMode(density.id, density.defaultModeId, 'tight')
  const scale = graph.createVariable('Scale', 'STRING', density.id, 'tight')
  for (const name of ['loose', 'wide']) {
    scale.valuesByMode[expectDefined(graph.createMode(density.id, name))] = name
  }
  const scene = sceneOf(editor)
  const [definition] = scene.named('Chip').componentPropertyDefinitions
  const host = graph.createNode('FRAME', editor.state.currentPageId, { name: 'Host' })
  graph.createInstance(scene.named('Scale=tight').id, host.id, {
    name: 'Placed',
    variantBindings: { [definition.id]: scale.id }
  })
  return scene
}

describe('edits in hidden variants across a library update', () => {
  async function updated(revise: (library: HiddenLayers) => void) {
    const library = chipLibrary()
    const consumer = new SceneGraph()
    const first = await createLibraryRevision({ ...LIBRARY, graph: library.graph })
    for (const key of ['chip', 'moon']) {
      materializeLibraryAsset(consumer, first, key)
    }
    const scene = consumerOf(consumer)
    editEveryVariant(scene)
    revise(library)
    const next = await createLibraryRevision({
      ...LIBRARY,
      graph: library.graph,
      previousRevisionId: first.manifest.revisionId
    })
    updateLibraryDefinitions(consumer, next)
    return scene
  }

  test('stay on the layers the revision keeps', async () => {
    const scene = await updated(({ graph, named }) => {
      graph.updateNode(named('Badge loose').id, { cornerRadius: 2 })
      graph.createNode('RECTANGLE', named('Scale=loose').id, { name: 'Added loose' })
    })

    const reopened = await openedAgain(scene)

    expect(editsOf(reopened)).toEqual(EDITS)
    reopened.show('loose')
    expect(reopened.layer('Badge').cornerRadius).toBe(2)
    expect(reopened.layer('Added').name).toBe('Added loose')
  })

  test('go with the layers and variants the revision drops', async () => {
    const scene = await updated(({ graph, named }) => {
      graph.deleteNode(named('Badge loose').id)
      graph.deleteNode(named('Scale=wide').id)
    })

    const bytes = await savedWhole(scene)
    const reopened = await opened(bytes)

    expect(reopened.layer('Badge').opacity).toBe(0.25)
    reopened.show('loose')
    expect(reopened.iconComponent()).toBe('Moon')
    expect(savedLayerClaims(await savedWhole(reopened))).toEqual(savedLayerClaims(bytes))
  })
})

describe('edits in hidden variants of a set deleted while in use', () => {
  function keptAside(scene: HiddenLayers): string[] {
    const internal = scene.graph.getPages(true).find(({ internalOnly }) => internalOnly)
    return scene.graph.getChildren(expectDefined(internal).id).map(({ name }) => name)
  }

  test.each([0, 1])('are saved with the set kept aside, %d deep', async (depth) => {
    const scene = hiddenLayers(depth)
    editEveryVariant(scene)
    scene.editor.select([scene.named('Chip').id])
    scene.editor.deleteSelected()
    expect(keptAside(scene)).toEqual(['Chip'])

    const reopened = await openedAgain(scene)

    expect(keptAside(reopened)).toContain('Chip')
    expect(editsOf(reopened)).toEqual(EDITS)
    expect(editsOf(await openedAgain(reopened))).toEqual(EDITS)
  })

  test.each([0, 1])(
    'stay out of a removed variant another instance keeps aside, %d deep',
    async (depth) => {
      const scene = hiddenLayers(depth)
      const removed = scene.named('Scale=loose').id
      scene.graph.createInstance(removed, scene.editor.state.currentPageId, { name: 'Other' })
      editEveryVariant(scene)
      expect(scene.editor.removeVariant(removed)).toBe(true)
      expect(keptAside(scene)).toEqual(['Scale=loose'])

      const onlyShown = hiddenLayers(depth)
      onlyShown.change('Badge', { opacity: 0.25 })

      const reopened = await openedAgain(scene)

      expect(reopened.look()).toEqual((await openedAgain(onlyShown)).look())
      const other = reopened.graph.flattenTree(reopened.named('Other').id)
      expect(other.map(({ node }) => node.name)).toContain('Badge loose')
      expect(other.every(({ node }) => node.opacity === 1)).toBe(true)
      reopened.show('wide')
      expect(reopened.layer('Caption').text).toBe('Typed')

      scene.editor.undo.undo()
      expect(editsOf(await openedAgain(scene))).toEqual(EDITS)
    }
  )
})
