import { beforeAll, describe, expect, test } from 'bun:test'

import { boundChip, layerNamed, showMode } from '#core-tests/helpers/bound-variants'
import { archiveOfRecords } from '#core-tests/helpers/fig/archive'
import { LIBRARY_ICON, written } from '#core-tests/helpers/fig/missing-component'

import { createEditor, type Editor } from '@open-pencil/core'
import { parseFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import type { GUID } from '@open-pencil/kiwi/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { setLayerOverride, shownMissingComponentId } from '@open-pencil/scene-graph/instances'
import { missingComponentSwap } from '@open-pencil/scene-graph/instances/overrides'
import { expectDefined } from '@open-pencil/test-support/assert'
import { guid } from '@open-pencil/test-support/fig/guid'

const OTHER_ICON = guid(77, 99)

function missingIcon(graph: SceneGraph, parentId: string, name: string): SceneNode {
  const icon = graph.createNode('INSTANCE', parentId, { name, width: 16, height: 16 })
  icon.source.fig.rawNodeFields = { symbolData: { symbolID: LIBRARY_ICON } }
  return icon
}

function swapToOther(graph: SceneGraph, icon: SceneNode): void {
  const owner = expectDefined(
    setLayerOverride(graph, icon, 'componentId', missingComponentSwap(OTHER_ICON))
  )
  graph.updateNode(owner.id, { instanceOverrides: owner.instanceOverrides })
}

/** The missing component each icon in the chip names, by the icon's name. */
function iconsIn(graph: SceneGraph, chip: SceneNode): Record<string, GUID | undefined> {
  const icons = graph.getChildren(chip.id).filter(({ type }) => type === 'INSTANCE')
  return Object.fromEntries(icons.map((icon) => [icon.name, shownMissingComponentId(graph, icon)]))
}

type Placement = 'on the page' | 'in another instance'

interface Shown {
  tight: Record<string, GUID>
  loose: Record<string, GUID>
}

const PLAIN: Shown = {
  tight: { Icon: LIBRARY_ICON },
  loose: { Icon: LIBRARY_ICON, Mark: LIBRARY_ICON }
}
const SWAPPED: Shown = {
  tight: { Icon: OTHER_ICON },
  loose: { Icon: OTHER_ICON, Mark: OTHER_ICON }
}

/**
 * A chip whose variant follows the page's density, with an instance of a component the file
 * lacks in both variants and one only the loose variant draws, which is a star's there.
 */
function chipDocument(placement: Placement, swapped: boolean, markIsStar = false) {
  const { editor, graph, collection, compact, roomy, tight, loose, chip } = boundChip()
  const page = editor.state.currentPageId
  const star = graph.createNode('COMPONENT', page, { name: 'Star', width: 16, height: 16 })
  graph.createNode('RECTANGLE', star.id, { name: 'Dot', width: 4, height: 4 })
  missingIcon(graph, tight.id, 'Icon')
  if (markIsStar) {
    graph.createInstance(star.id, loose.id, { name: 'Mark' })
  } else {
    missingIcon(graph, loose.id, 'Mark')
  }
  missingIcon(graph, loose.id, 'Icon')
  graph.updateNode(chip.id, { name: 'Chip' })
  graph.syncInstance(chip.id)
  let placed = chip
  if (placement === 'in another instance') {
    const card = graph.createNode('COMPONENT', page, { name: 'Card', width: 200, height: 40 })
    graph.reparentNode(chip.id, card.id)
    const placedCard = expectDefined(
      graph.createInstance(card.id, page, { name: 'Placed card', y: 300 })
    )
    placed = layerNamed(graph, placedCard.id, 'Chip')
  }
  showMode(editor, collection.id, roomy)
  if (swapped) {
    for (const name of ['Icon', 'Mark']) {
      swapToOther(graph, layerNamed(graph, placed.id, name))
    }
    graph.syncInstances(loose.id)
  }
  const modes = { tight: compact, loose: roomy }
  return { editor, graph, placed, collectionId: collection.id, modes }
}

function placedChip(graph: SceneGraph): SceneNode {
  const layers = [...graph.getAllNodes()]
  const card = layers.find(({ name }) => name === 'Placed card')
  return card
    ? layerNamed(graph, card.id, 'Chip')
    : expectDefined(layers.find(({ name, type }) => name === 'Chip' && type === 'INSTANCE'))
}

async function reopened(graph: SceneGraph): Promise<Editor> {
  const saved = await parseFigFile(archiveOfRecords(await written(graph)))
  populateAllFigPages(saved)
  return createEditor({ graph: saved })
}

function densityOf(graph: SceneGraph) {
  const collection = expectDefined([...graph.variableCollections.values()][0])
  const [tight, loose] = collection.modes.map(({ modeId }) => modeId)
  return { collectionId: collection.id, modes: { tight, loose } }
}

beforeAll(initCodec)

const placements: Placement[] = ['on the page', 'in another instance']
const cases: Array<[Placement, string, boolean, Shown]> = placements.flatMap((placement) => [
  [placement, 'plain', false, PLAIN],
  [placement, 'swapped to another missing one', true, SWAPPED]
])

describe.each(cases)(
  'a chip %s, its variant picked by a variable, with %s icons of a missing component',
  (placement, _, swapped, shown) => {
    test('keeps them through a mode switch and back, and its undo and redo', () => {
      const { editor, graph, placed, collectionId, modes } = chipDocument(placement, swapped)
      const page = expectDefined(graph.getNode(editor.state.currentPageId))
      const setMode = (modeId: string) =>
        editor.updateNodeWithUndo(page.id, { variableModes: { [collectionId]: modeId } })
      const shows = () => iconsIn(graph, placed)
      expect(shows()).toEqual(shown.loose)
      setMode(modes.tight)
      expect(shows()).toEqual(shown.tight)
      setMode(modes.loose)
      expect(shows()).toEqual(shown.loose)
      editor.undoAction()
      expect(shows()).toEqual(shown.tight)
      editor.undoAction()
      expect(shows()).toEqual(shown.loose)
      editor.redoAction()
      expect(shows()).toEqual(shown.tight)
    })

    test('names them after it is detached, and again after an undo', async () => {
      const { editor, graph, placed } = chipDocument(placement, swapped)
      const chipName = placed.name
      let frameId = ''
      editor.recordEdit({ label: 'Detach' }, () => {
        frameId = expectDefined(graph.detachInstance(placed.id)).id
      })
      const frame = expectDefined(graph.getNode(frameId))
      expect(frame).toMatchObject({ name: chipName, type: 'FRAME' })
      expect(iconsIn(graph, frame)).toEqual(shown.loose)
      const saved = await reopened(graph)
      const savedFrame = [...saved.graph.getAllNodes()].find(
        ({ name, type }) => name === chipName && type === 'FRAME'
      )
      expect(iconsIn(saved.graph, expectDefined(savedFrame))).toEqual(shown.loose)
      editor.undoAction()
      expect(iconsIn(graph, placedChip(graph))).toEqual(shown.loose)
    })

    const copies: Array<[string, (editor: Editor, id: string) => Promise<string>]> = [
      [
        'duplicate',
        async ({ graph, state }, id) => expectDefined(graph.cloneTree(id, state.currentPageId)).id
      ],
      [
        'pasted copy',
        async (editor, id) => {
          editor.select([id])
          const { snapshot } = await editor.prepareCopy()
          editor.select([])
          await editor.pasteSnapshot(expectDefined(snapshot))
          return expectDefined([...editor.state.selectedIds][0])
        }
      ]
    ]
    test.each(copies)('shows them in a %s in both modes', async (_name, copy) => {
      const { editor, graph, placed, collectionId, modes } = chipDocument(placement, swapped)
      const id = await copy(editor, placed.id)
      const shows = () => iconsIn(graph, expectDefined(graph.getNode(id)))
      expect(id).not.toBe(placed.id)
      expect(shows()).toEqual(shown.loose)
      showMode(editor, collectionId, modes.tight)
      expect(shows()).toEqual(shown.tight)
      showMode(editor, collectionId, modes.loose)
      expect(shows()).toEqual(shown.loose)
    })

    test('keeps them through two full saves, and a mode switch after each', async () => {
      const expectBothModes = (editor: Editor) => {
        const { graph } = editor
        const { collectionId, modes } = densityOf(graph)
        const shows = () => iconsIn(graph, placedChip(graph))
        expect(shows()).toEqual(shown.loose)
        showMode(editor, collectionId, modes.tight)
        expect(shows()).toEqual(shown.tight)
        showMode(editor, collectionId, modes.loose)
        expect(shows()).toEqual(shown.loose)
      }
      const once = await reopened(chipDocument(placement, swapped).graph)
      expectBothModes(once)
      expectBothModes(await reopened(once.graph))
    })
  }
)

test.each(['Star', 'a missing component'])(
  'a chip gives way to %s when the instance around it is swapped to a component that shows it',
  (shown) => {
    const { graph, placed } = chipDocument('in another instance', false)
    const panel = graph.createNode('COMPONENT', graph.getPages()[0].id, { name: 'Panel' })
    const star = expectDefined([...graph.getAllNodes()].find(({ name }) => name === 'Star'))
    if (shown === 'Star') {
      graph.createInstance(star.id, panel.id, { name: 'Chip' })
    } else {
      missingIcon(graph, panel.id, 'Chip')
    }
    const card = expectDefined(placed.parentId)
    graph.swapInstanceComponent(card, panel.id, { keepName: true })
    const chip = layerNamed(graph, card, 'Chip')
    expect(chip.componentId).toBe(shown === 'Star' ? star.id : null)
    expect(graph.getChildren(chip.id).map(({ name }) => name)).toEqual(
      shown === 'Star' ? ['Dot'] : []
    )
  }
)

describe.each(placements)('a chip %s, whose loose variant holds a star', (placement) => {
  test('shows the missing component swapped in for the star, without its layers', async () => {
    const { graph } = chipDocument(placement, true, true)
    const editor = await reopened(graph)
    const { collectionId, modes } = densityOf(editor.graph)
    const mark = () => layerNamed(editor.graph, placedChip(editor.graph).id, 'Mark')
    const shows = () => [
      shownMissingComponentId(editor.graph, mark()),
      editor.graph.getChildren(mark().id).length
    ]
    expect(shows()).toEqual([OTHER_ICON, 0])
    showMode(editor, collectionId, modes.tight)
    showMode(editor, collectionId, modes.loose)
    expect(shows()).toEqual([OTHER_ICON, 0])
  })
})
