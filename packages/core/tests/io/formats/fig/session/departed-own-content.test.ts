import { afterEach, beforeAll, expect, test } from 'bun:test'

import {
  ASSIGNED_LOOK,
  badgeLook,
  badgeSet,
  DEFAULT_LOOK,
  MAIN_LOOK,
  named
} from '#core-tests/helpers/fig/badge-set'
import {
  createEditorWithRenderer,
  disposeFlattenEditors,
  loadInterRegular
} from '#core-tests/helpers/flatten'
import { omit } from 'es-toolkit'

import type { Editor } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { createFigDocumentSession } from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { deleteKeepingUsedMainComponents } from '@open-pencil/scene-graph/instances'
import { expectDefined } from '@open-pencil/test-support/assert'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'
import { withTextMeasurer } from '#core/layout/text/measurement'

beforeAll(async () => {
  await initCodec()
  await loadInterRegular()
})

afterEach(disposeFlattenEditors)

async function open(bytes: Uint8Array, populate: 'all' | 'first-page' = 'all') {
  return parseFigFile(bytes.slice().buffer, { populate })
}

const looks = (graph: SceneGraph) => ({
  main: badgeLook(graph, 'Kind=Fancy'),
  use: badgeLook(graph, 'Default use'),
  assigned: badgeLook(graph, 'Assigned use'),
  nested: badgeLook(graph, 'Nested use')
})

const SET_DEFAULTS = { label: 'Plain', dot: false, icon: 'Moon', faded: 1 }

const AFTER_LEAVING = {
  main: SET_DEFAULTS,
  use: SET_DEFAULTS,
  assigned: ASSIGNED_LOOK,
  nested: SET_DEFAULTS
}

type Leave = (editor: Editor, variant: string) => unknown

function reparented(editor: Editor, variant: string, parentId: string) {
  const api = new FigmaAPI(editor.graph)
  const [parent, child] = [parentId, variant].map((id) => expectDefined(api.getNodeById(id), id))
  return editor.recordEditAsync({ label: 'Script' }, async () => parent.appendChild(child))
}

const firstPage = (editor: Editor) => editor.graph.getPages()[0].id

const WAYS_OUT: Record<string, Leave> = {
  delete: (editor, variant) => {
    editor.select([variant])
    editor.deleteSelected()
  },
  flatten: (editor, variant) => {
    editor.select([variant])
    expect(editor.flattenSelected()).toBeString()
  },
  'remove variant': (editor, variant) => editor.removeVariant(variant),
  'script remove': (editor, variant) => {
    const proxy = expectDefined(new FigmaAPI(editor.graph).getNodeById(variant), variant)
    return editor.recordEditAsync({ label: 'Script' }, async () => proxy.remove())
  },
  'layers panel': (editor, variant) => editor.reorderChildWithUndo(variant, firstPage(editor), 0),
  'move to page': (editor, variant) => {
    editor.select([variant])
    editor.moveToPage(editor.graph.getPages()[1].id)
  },
  'script appendChild': (editor, variant) => reparented(editor, variant, firstPage(editor))
}

type Opened = 'new' | 'all' | 'first-page'
const OPENED: Opened[] = ['new', 'all', 'first-page']

async function badgeOpened(as: Opened): Promise<SceneGraph> {
  const source = badgeSet()
  return as === 'new' ? source : open(await exportFigFile(source), as)
}

/** Every layer without the list of fields edited since the file opened, which a sync only adds to. */
const layers = (graph: SceneGraph) =>
  new Map(
    [...graph.getAllNodes()].map((node) => [
      node.id,
      structuredClone({ ...node, source: omit(node.source, ['editedFields']) })
    ])
  )

const CASES = Object.entries(WAYS_OUT).flatMap(([way, leave]) =>
  OPENED.map((as) => [way, as, leave] as const)
)

test.each(CASES)(
  'a variant that leaves its set by %s shows the set’s defaults, undone and redone (%s)',
  async (_, as, leave) => {
    const graph = await badgeOpened(as)
    const { editor } = await createEditorWithRenderer({ graph })
    const main = named(graph, 'Kind=Fancy')
    const setId = main.parentId
    const before = layers(graph)
    await leave(editor, main.id)
    editor.flushComponentSync()
    expect(main.parentId).not.toBe(setId)
    expect(badgeLook(graph, 'Kind=Fancy')).toEqual(SET_DEFAULTS)
    if (as !== 'first-page') {
      expect(looks(graph)).toEqual(AFTER_LEAVING)
    }
    const after = layers(graph)
    editor.undoAction()
    editor.flushComponentSync()
    expect(layers(graph)).toEqual(before)
    editor.redoAction()
    editor.flushComponentSync()
    expect(layers(graph)).toEqual(after)
  }
)

test('a page loaded after a variant leaves its set shows the defaults on its instances', async () => {
  const bytes = await exportFigFile(badgeSet())
  const session = createFigDocumentSession(bytes.slice().buffer)
  const [first, second] = session.pages
  session.loadPage(first.id)
  const { graph } = session
  const main = named(graph, 'Kind=Fancy')
  deleteKeepingUsedMainComponents(graph, [main.id])
  graph.syncInstances(main.id)
  session.loadPage(second.id)
  expect(looks(graph)).toEqual(AFTER_LEAVING)
  graph.updateNode(main.childIds[0], { opacity: 0.9 })
  graph.syncInstances(main.id)
  expect(looks(graph)).toEqual(AFTER_LEAVING)
})

const SAVES = (['delete', 'layers panel'] as const).flatMap((way) =>
  OPENED.flatMap((as) => (['patched', 'whole'] as const).map((save) => [way, as, save] as const))
)

test.each(SAVES)(
  'a variant and its instances look the same after two saves (%s, %s, %s)',
  async (way, as, save) => {
    const graph = await badgeOpened(as)
    const { editor } = await createEditorWithRenderer({ graph })
    WAYS_OUT[way](editor, named(graph, 'Kind=Fancy').id)
    editor.flushComponentSync()
    if (save === 'whole') {
      releaseFigArchive(graph)
    }
    const reopened = await open(await exportFigFile(graph))
    expect(looks(reopened)).toEqual(AFTER_LEAVING)
    reopened.updateNode(named(reopened, 'Kind=Fancy').id, { opacity: 0.9 })
    expect(looks(await open(await exportFigFile(reopened)))).toEqual(AFTER_LEAVING)
  }
)

test.each(['all', 'first-page'] as const)(
  'a variant whose leaving is undone is saved with its own content (%s)',
  async (as) => {
    const graph = await badgeOpened(as)
    const { editor } = await createEditorWithRenderer({ graph })
    WAYS_OUT['layers panel'](editor, named(graph, 'Kind=Fancy').id)
    editor.flushComponentSync()
    editor.undoAction()
    editor.flushComponentSync()
    expect(looks(await open(await exportFigFile(graph)))).toEqual({
      main: MAIN_LOOK,
      use: DEFAULT_LOOK,
      assigned: ASSIGNED_LOOK,
      nested: DEFAULT_LOOK
    })
  }
)

test.each(OPENED)(
  'a variant moved straight into another set keeps its own content (%s)',
  async (as) => {
    const graph = await badgeOpened(as)
    const { editor } = await createEditorWithRenderer({ graph })
    const other = graph.createNode('COMPONENT_SET', firstPage(editor), { name: 'Other' })
    const main = named(graph, 'Kind=Fancy')
    editor.reorderChildWithUndo(main.id, other.id, 0)
    editor.flushComponentSync()
    expect(badgeLook(graph, main.name)).toEqual(MAIN_LOOK)
    const reopened = await open(await exportFigFile(graph))
    expect(badgeLook(reopened, main.name)).toEqual(MAIN_LOOK)
  }
)

const fitText = (text: string) => ({ width: text.length * 10, height: 20 })

test.each(['NONE', 'HORIZONTAL'] as const)(
  'a text sized to its content is measured as it takes the default, and on undo (%s layout)',
  async (layoutMode) => {
    const graph = badgeSet()
    const { editor } = await createEditorWithRenderer({ graph })
    const main = named(graph, 'Kind=Fancy')
    const label = expectDefined(graph.getNode(main.childIds[0]), 'label')
    withTextMeasurer(
      ({ text }) => fitText(text),
      () => {
        graph.updateNode(main.id, { layoutMode })
        editor.updateNode(label.id, {
          textAutoResize: 'WIDTH_AND_HEIGHT',
          text: 'A much longer own label'
        })
        editor.flushComponentSync()
        const sizes = () =>
          [label, graph.getChildren(named(graph, 'Default use').id)[0]].map(
            ({ width, height }) => ({ width, height })
          )
        const expectSizes = (text: string) => {
          editor.flushComponentSync()
          expect(sizes()).toEqual([fitText(text), fitText(text)])
        }
        expectSizes('A much longer own label')
        WAYS_OUT.delete(editor, main.id)
        expectSizes('Plain')
        editor.undoAction()
        expectSizes('A much longer own label')
        editor.redoAction()
        expectSizes('Plain')
      }
    )
  }
)

test('a layer a variable sets keeps showing the variable', async () => {
  const graph = badgeSet()
  const collection = graph.createCollection('Copy')
  const words = graph.createVariable('Words', 'STRING', collection.id, 'From a variable')
  const main = named(graph, 'Kind=Fancy')
  const [label] = main.childIds
  graph.updateNode(label, { text: 'From a variable', boundVariables: { text: words.id } })
  deleteKeepingUsedMainComponents(graph, [main.id])
  expect(badgeLook(graph, 'Kind=Fancy')).toEqual({ ...SET_DEFAULTS, label: 'From a variable' })
})
