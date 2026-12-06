import { describe, expect, test } from 'bun:test'

import { layerNamed, showMode, withOwnLayers } from '#core-tests/helpers/bound-variants'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { keptNodeCount } from '@open-pencil/scene-graph/instances'
import { expectDefined } from '@open-pencil/test-support/assert'

function withSetAsideBadge() {
  const scene = withOwnLayers()
  const badgeId = layerNamed(scene.graph, scene.chip.id, 'Badge').id
  scene.editor.updateNodeWithUndo(badgeId, { opacity: 0.3 })
  showMode(scene.editor, scene.collection.id, scene.roomy)
  const other = scene.graph.createNode('RECTANGLE', scene.editor.state.currentPageId)
  const keptBefore = keptNodeCount(scene.graph)
  scene.editor.undo.clear()
  return { ...scene, badgeId, other, keptBefore }
}

function detachByScript(scene: ReturnType<typeof withSetAsideBadge>) {
  return expectDefined(new FigmaAPI(scene.graph).getNodeById(scene.chip.id)).detachInstance()
}

function expectBadgeBack(scene: ReturnType<typeof withSetAsideBadge>) {
  showMode(scene.editor, scene.collection.id, scene.compact)
  expect(scene.graph.getNode(scene.chip.id)?.type).toBe('INSTANCE')
  expect(layerNamed(scene.graph, scene.chip.id, 'Badge').id).toBe(scene.badgeId)
  expect(layerNamed(scene.graph, scene.chip.id, 'Badge').opacity).toBe(0.3)
}

async function detachByUserNextTick(scene: ReturnType<typeof withSetAsideBadge>) {
  await Promise.resolve()
  scene.editor.select([scene.chip.id])
  scene.editor.detachInstance()
}

function detachMeanwhile(scene: ReturnType<typeof withSetAsideBadge>) {
  return scene.graph.waitOutsideEdit(detachByUserNextTick(scene))
}

describe('set-aside layers a scripted detach drops', () => {
  test('undoing a script that detaches and deletes the frame brings them back', () => {
    const scene = withSetAsideBadge()

    scene.editor.recordEdit({ label: 'Script' }, () => {
      detachByScript(scene).remove()
    })
    scene.editor.undo.undo()

    expect(keptNodeCount(scene.graph)).toBe(scene.keptBefore)
    expectBadgeBack(scene)
  })

  test('a nested detach that fails and is caught leaves the outer step without them', () => {
    const scene = withSetAsideBadge()

    scene.editor.recordEdit({ label: 'Outer' }, () => {
      try {
        scene.editor.recordEdit({ label: 'Inner' }, () => {
          detachByScript(scene)
          throw new Error('Inner failed')
        })
      } catch {
        scene.graph.updateNode(scene.other.id, { opacity: 0.5 })
      }
    })
    scene.editor.undo.undo()
    scene.editor.undo.redo()

    expect(keptNodeCount(scene.graph)).toBe(scene.keptBefore)
    expectBadgeBack(scene)
  })

  test('a detach made while an async edit waits outside itself is only the detach’s', async () => {
    const scene = withSetAsideBadge()

    await scene.editor.recordEditAsync({ label: 'Agent' }, async () => {
      await detachMeanwhile(scene)
      scene.graph.updateNode(scene.other.id, { opacity: 0.4 })
    })
    const agentStep = expectDefined(scene.editor.undo.stacks.undo.at(-1))
    expect(agentStep.changes.map((change) => change.kind)).not.toContain('dropped-kept-copies')
    scene.editor.undo.undo()
    expect(keptNodeCount(scene.graph)).toBe(0)
    scene.editor.undo.undo()

    expect(keptNodeCount(scene.graph)).toBe(scene.keptBefore)
    expectBadgeBack(scene)
  })

  test('an async edit that fails leaves a detach made while it waited alone', async () => {
    const scene = withSetAsideBadge()

    const agent = scene.editor.recordEditAsync({ label: 'Agent' }, async () => {
      await detachMeanwhile(scene)
      throw new Error('Agent failed')
    })
    await expect(agent).rejects.toThrow('Agent failed')

    expect(scene.chip.type).toBe('FRAME')
    expect(keptNodeCount(scene.graph)).toBe(0)
    scene.editor.undo.undo()
    expectBadgeBack(scene)
  })
})
