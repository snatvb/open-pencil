import { beforeAll, expect, test } from 'bun:test'

import {
  lampDocument,
  LAMP_NAMES,
  lampNames,
  lampSwitched,
  recordsOf,
  workingLamp
} from '#core-tests/helpers/fig/variant-properties'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { openTestEditor } from '@open-pencil/test-support/editor'
import { layerNamed } from '@open-pencil/test-support/traversal'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'

beforeAll(initCodec)

const reopened = (bytes: Uint8Array) => parseFigFile(bytes.slice().buffer, { populate: 'all' })

function lampsPickedByVariable(): SceneGraph {
  const graph = lampDocument()
  const collection = graph.createCollection('Time')
  graph.renameMode(collection.id, collection.defaultModeId, 'Night')
  const variable = graph.createVariable('Mode', 'STRING', collection.id, 'Dim')
  variable.valuesByMode[expectDefined(graph.createMode(collection.id, 'Day'))] = 'Bright'
  for (const name of ['Desk', 'Hall']) {
    graph.updateNode(layerNamed(graph, name).id, { variantBindings: { 'lamp:mode': variable.id } })
  }
  return graph
}

function deleteDim(graph: SceneGraph): void {
  const editor = openTestEditor({ graph })
  editor.select([layerNamed(graph, 'Mode=Dim').id])
  editor.deleteSelected()
}

for (const removed of [false, true]) {
  test.each([
    ['saves', false],
    ['full saves', true]
  ])(
    `an instance a variable picks a ${removed ? 'removed' : 'live'} variant for keeps its properties over three %s`,
    async (_name, whole) => {
      let graph = await reopened(await exportFigFile(lampsPickedByVariable()))
      if (removed) {
        deleteDim(graph)
      }
      for (const opacity of [0.9, 0.8, 0.7]) {
        graph.updateNode(layerNamed(graph, 'Mode=Dim').id, { opacity })
        if (whole) {
          releaseFigArchive(graph)
        }
        const bytes = await exportFigFile(graph)
        expect(lampNames(recordsOf(bytes))).toEqual(LAMP_NAMES)
        for (const name of ['Desk', 'Hall']) {
          expect(lampSwitched(await reopened(bytes), name)).toEqual(workingLamp(name))
        }
        graph = await reopened(bytes)
      }
    }
  )
}
