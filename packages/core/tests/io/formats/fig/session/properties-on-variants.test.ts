import { afterEach, beforeAll, expect, test } from 'bun:test'

import { encodeArchive } from '#core-tests/helpers/fig/archive'
import { definitionsOf, guidOf } from '#core-tests/helpers/fig/component-sets'
import { brokenPropertyLinks } from '#core-tests/helpers/fig/property-links'
import {
  asInstance,
  copiesOf,
  lampDocument,
  lampSwitched,
  recordNamed,
  recordsOf,
  workingLamp
} from '#core-tests/helpers/fig/variant-properties'

import type { Editor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { openTestEditor } from '@open-pencil/test-support/editor'
import { layerNamed } from '@open-pencil/test-support/traversal'

import { releaseReaderRecovery } from '#core/kiwi/fig/session/document-state'

type Loaded = 'all' | 'first-page'
type Edit = (editor: Editor, graph: SceneGraph) => unknown

const opened = new Set<SceneGraph>()

beforeAll(initCodec)

afterEach(() => {
  opened.forEach(releaseReaderRecovery)
  opened.clear()
})

async function open(bytes: Uint8Array, populate: Loaded = 'all') {
  const graph = await parseFigFile(bytes.slice().buffer, { populate })
  opened.add(graph)
  return graph
}

/** Up to 0.16 each variant defined the properties itself, and its set only the variant ones. */
async function fileFrom016() {
  const parsed = parseFigBuffer((await exportFigFile(lampDocument())).slice().buffer)
  const set = recordNamed(parsed.nodeChanges, 'Lamp')
  const definitions = definitionsOf(set)
  const byGuid = new Map(definitions.map((definition) => [guidOf(definition.id), definition]))
  for (const name of ['Mode=Bright', 'Mode=Dim']) {
    const variant = recordNamed(parsed.nodeChanges, name)
    variant.componentPropDefs = copiesOf(variant).map(({ id, parentPropDefId }) => ({
      ...expectDefined(byGuid.get(guidOf(parentPropDefId)), 'definition'),
      id
    }))
  }
  set.componentPropDefs = definitions.filter(({ type }) => type === 'VARIANT')
  return encodeArchive(parsed)
}

const dim = (graph: SceneGraph) => layerNamed(graph, 'Mode=Dim')

const moveOut: Edit = (editor, graph) =>
  editor.reorderChildWithUndo(dim(graph).id, graph.getPages()[0].id, 0)

const EDITS: Record<string, Edit> = {
  'a layer of a variant changed': (editor, graph) =>
    editor.updateNodeWithUndo(layerNamed(graph, 'Dim caption').id, { opacity: 0.5 }),
  'a variant resized': (editor, graph) =>
    editor.updateNodeWithUndo(dim(graph).id, { width: dim(graph).width + 10 }),
  'a variant moved out': moveOut,
  'a variant moved out and back': (editor, graph) => {
    moveOut(editor, graph)
    editor.reorderChildWithUndo(dim(graph).id, layerNamed(graph, 'Lamp').id, 1)
  }
}

const LOADED: Loaded[] = ['all', 'first-page']
const CASES = Object.entries(EDITS).flatMap(([name, edit]) =>
  LOADED.map((loaded) => ({ name, edit, loaded }))
)

const shownProperties = (graph: SceneGraph, name: string) =>
  Object.entries(asInstance(graph, layerNamed(graph, name).id).componentProperties)
    .filter(([, { type }]) => type !== 'VARIANT')
    .map(([key]) => key.split('#')[0])
    .sort()

async function expectEachPropertyOnce(bytes: Uint8Array) {
  expect(brokenPropertyLinks(recordsOf(bytes))).toEqual([])
  const graph = await open(bytes)
  for (const name of ['Desk', 'Hall']) {
    expect(shownProperties(graph, name)).toEqual(['Bulb', 'Caption', 'Glow', 'Shade'])
    expect(lampSwitched(graph, name)).toEqual(workingLamp(name))
  }
}

test.each(CASES)(
  'a set with its properties on the variants shows and switches each once after $name, saved, undone, and saved ($loaded)',
  async ({ edit, loaded }) => {
    const graph = await open(await fileFrom016(), loaded)
    const editor = openTestEditor({ graph })
    edit(editor, graph)
    await expectEachPropertyOnce(await exportFigFile(graph))
    while (editor.undo.canUndo) {
      editor.undoAction()
    }
    await expectEachPropertyOnce(await exportFigFile(graph))
  }
)

test.each(LOADED)(
  'a variant pasted into its own set repeats no property id when its properties were on the variants (%s)',
  async (loaded) => {
    const graph = await open(await fileFrom016(), loaded)
    const editor = openTestEditor({ graph })
    editor.select([dim(graph).id])
    const { snapshot } = await editor.prepareCopy()
    editor.select([layerNamed(graph, 'Lamp').id])
    await editor.pasteSnapshot(expectDefined(snapshot, 'snapshot'))
    await expectEachPropertyOnce(await exportFigFile(graph))
  }
)
