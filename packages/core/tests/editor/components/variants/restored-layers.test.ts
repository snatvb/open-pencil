import { describe, expect, test } from 'bun:test'

import { layerNamed, showMode, withOwnLayers } from '#core-tests/helpers/bound-variants'

import { keptNode, keptNodeCount } from '@open-pencil/scene-graph/instances'

function withFadedBadge() {
  const scene = withOwnLayers()
  const badgeId = layerNamed(scene.graph, scene.chip.id, 'Badge').id
  scene.editor.updateNodeWithUndo(badgeId, { opacity: 0.3 })
  return { ...scene, badgeId }
}

type Scene = ReturnType<typeof withFadedBadge>

function expectBadgeSetAside(scene: Scene, keptWhileAside: number) {
  expect(scene.graph.getNode(scene.badgeId)).toBeUndefined()
  expect(keptNode(scene.graph, scene.badgeId)?.opacity).toBe(0.3)
  expect(keptNodeCount(scene.graph)).toBe(keptWhileAside)
}

function expectBadgeShown(scene: Scene, keptWhileShown: number) {
  expect(layerNamed(scene.graph, scene.chip.id, 'Badge').id).toBe(scene.badgeId)
  expect(layerNamed(scene.graph, scene.chip.id, 'Badge').opacity).toBe(0.3)
  expect(keptNode(scene.graph, scene.badgeId)).toBeUndefined()
  expect(keptNodeCount(scene.graph)).toBe(keptWhileShown)
}

function expectRoundTrips(scene: Scene, keptWhileAside: number, keptWhileShown: number) {
  for (let round = 0; round < 2; round++) {
    scene.editor.undo.undo()
    expectBadgeSetAside(scene, keptWhileAside)
    scene.editor.undo.redo()
    expectBadgeShown(scene, keptWhileShown)
  }
}

describe('a set-aside layer an undoable step brings back', () => {
  test('keeps its id and override through undo and redo of the user’s mode switch', () => {
    const scene = withFadedBadge()
    scene.setMode(scene.roomy)
    const keptWhileAside = keptNodeCount(scene.graph)
    scene.setMode(scene.compact)
    const keptWhileShown = keptNodeCount(scene.graph)
    expectBadgeShown(scene, keptWhileShown)

    expectRoundTrips(scene, keptWhileAside, keptWhileShown)
  })

  test('keeps its id and override through undo and redo of a script’s mode switch', () => {
    const scene = withFadedBadge()
    showMode(scene.editor, scene.collection.id, scene.roomy)
    const keptWhileAside = keptNodeCount(scene.graph)
    scene.editor.undo.clear()
    scene.editor.recordEdit({ label: 'Script' }, () => {
      showMode(scene.editor, scene.collection.id, scene.compact)
    })
    const keptWhileShown = keptNodeCount(scene.graph)
    expectBadgeShown(scene, keptWhileShown)

    expectRoundTrips(scene, keptWhileAside, keptWhileShown)
  })

  test('is set aside again when the script that brought it back fails', () => {
    const scene = withFadedBadge()
    showMode(scene.editor, scene.collection.id, scene.roomy)
    const keptWhileAside = keptNodeCount(scene.graph)

    expect(() =>
      scene.editor.recordEdit({ label: 'Script' }, () => {
        showMode(scene.editor, scene.collection.id, scene.compact)
        throw new Error('script failed')
      })
    ).toThrow('script failed')

    expectBadgeSetAside(scene, keptWhileAside)
    showMode(scene.editor, scene.collection.id, scene.compact)
    expectBadgeShown(scene, keptNodeCount(scene.graph))
  })

  test('comes back once more after both mode switches are undone and redone', () => {
    const scene = withFadedBadge()
    const keptAtFirst = keptNodeCount(scene.graph)
    scene.setMode(scene.roomy)
    const keptWhileAside = keptNodeCount(scene.graph)
    scene.setMode(scene.compact)
    const keptWhileShown = keptNodeCount(scene.graph)

    scene.editor.undo.undo()
    scene.editor.undo.undo()
    expectBadgeShown(scene, keptAtFirst)
    scene.editor.undo.redo()
    expectBadgeSetAside(scene, keptWhileAside)
    scene.editor.undo.redo()
    expectBadgeShown(scene, keptWhileShown)
  })
})

describe('a set-aside layer one step moves more than once', () => {
  test('comes back as it was set aside after undo of a step that edited it in between', () => {
    const scene = withFadedBadge()
    showMode(scene.editor, scene.collection.id, scene.roomy)
    const keptWhileAside = keptNodeCount(scene.graph)
    scene.editor.undo.clear()
    scene.editor.recordEdit({ label: 'Script' }, () => {
      showMode(scene.editor, scene.collection.id, scene.compact)
      scene.editor.updateNode(scene.badgeId, { opacity: 0.6 })
      showMode(scene.editor, scene.collection.id, scene.roomy)
      showMode(scene.editor, scene.collection.id, scene.compact)
    })

    scene.editor.undo.undo()
    expectBadgeSetAside(scene, keptWhileAside)
    scene.editor.undo.redo()
    expect(layerNamed(scene.graph, scene.chip.id, 'Badge').opacity).toBe(0.6)
    scene.editor.undo.undo()
    expectBadgeSetAside(scene, keptWhileAside)
    showMode(scene.editor, scene.collection.id, scene.compact)
    expectBadgeShown(scene, keptNodeCount(scene.graph))
  })

  test('keeps nothing after undo of a step that set it aside, brought it back and set it aside', () => {
    const scene = withFadedBadge()
    const keptAtFirst = keptNodeCount(scene.graph)
    scene.editor.undo.clear()
    scene.editor.recordEdit({ label: 'Script' }, () => {
      showMode(scene.editor, scene.collection.id, scene.roomy)
      showMode(scene.editor, scene.collection.id, scene.compact)
      showMode(scene.editor, scene.collection.id, scene.roomy)
    })
    const keptAfter = keptNodeCount(scene.graph)
    const iconInStep = layerNamed(scene.graph, scene.chip.id, 'Icon').id

    for (let round = 0; round < 2; round++) {
      scene.editor.undo.undo()
      expectBadgeShown(scene, keptAtFirst)
      scene.editor.undo.redo()
      expectBadgeSetAside(scene, keptAfter)
    }
    scene.editor.undo.undo()
    showMode(scene.editor, scene.collection.id, scene.roomy)
    expect(layerNamed(scene.graph, scene.chip.id, 'Icon').id).not.toBe(iconInStep)
  })

  test('stays set aside through undo and redo when an inner edit that brought it back failed', () => {
    const scene = withFadedBadge()
    showMode(scene.editor, scene.collection.id, scene.roomy)
    const keptWhileAside = keptNodeCount(scene.graph)
    scene.editor.undo.clear()
    scene.editor.recordEdit({ label: 'Script' }, () => {
      expect(() =>
        scene.editor.recordEdit({ label: 'Inner' }, () => {
          showMode(scene.editor, scene.collection.id, scene.compact)
          throw new Error('inner failed')
        })
      ).toThrow('inner failed')
      scene.editor.updateNode(scene.chip.id, { x: scene.chip.x + 5 })
    })

    for (let round = 0; round < 2; round++) {
      scene.editor.undo.undo()
      expectBadgeSetAside(scene, keptWhileAside)
      scene.editor.undo.redo()
      expectBadgeSetAside(scene, keptWhileAside)
    }
  })
})
