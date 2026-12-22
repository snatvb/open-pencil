import { describe, expect, test } from 'bun:test'

import { recordedFor } from '#core-tests/helpers/bound-variants'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { instanceMainComponent, recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditor } from '#core/editor'

const RED = { r: 1, g: 0, b: 0, a: 1 }
const BLUE = { r: 0, g: 0, b: 1, a: 1 }
const FILL_COLOR = 'fills/0/color'
const FILL_COLOR_OVERRIDE = `boundVariables/${FILL_COLOR}`

function slotIn(graph: SceneGraph, root: SceneNode): SceneNode {
  return expectDefined(graph.getChildren(root.id)[0])
}

function pictureIn(graph: SceneGraph, root: SceneNode): SceneNode {
  return expectDefined(graph.getChildren(slotIn(graph, root).id)[0])
}

function placedInScreen(graph: SceneGraph, page: string, card: SceneNode): SceneNode {
  const screen = graph.createNode('COMPONENT', page, { name: 'Screen', width: 200, height: 200 })
  expectDefined(graph.createInstance(card.id, screen.id, { name: 'Card' }))
  const placedScreen = expectDefined(graph.createInstance(screen.id, page, { x: 900 }))
  return expectDefined(graph.getChildren(placedScreen.id)[0])
}

function bindFill(graph: SceneGraph, id: string, variableId: string): void {
  graph.updateNode(id, {
    fills: [{ type: 'SOLID', color: { ...RED }, opacity: 1, visible: true }]
  })
  graph.bindVariable(id, FILL_COLOR, variableId)
  recordInstanceOverride(graph, id, ['fills', FILL_COLOR_OVERRIDE])
}

function slottedCard() {
  const editor = createEditor()
  const { graph } = editor
  const page = editor.state.currentPageId
  const density = graph.createCollection('Density')
  const roomy = expectDefined(graph.createMode(density.id, 'Roomy'))
  const size = graph.createVariable('Size', 'STRING', density.id, 'sm')
  size.valuesByMode[roomy] = 'lg'
  const variantSet = (name: string, propertyId: string) =>
    graph.createNode('COMPONENT_SET', page, {
      name,
      componentPropertyDefinitions: [
        { id: propertyId, name: 'Size', type: 'VARIANT', defaultValue: '' }
      ]
    })
  const pictures = variantSet('Picture', 'picture:size')
  const picture = (value: string, side: number) => {
    const component = graph.createNode('COMPONENT', pictures.id, {
      name: `Size=${value}`,
      width: side,
      height: side,
      componentPropertyValues: { Size: value }
    })
    graph.createNode('RECTANGLE', component.id, { name: 'Art', width: side, height: side })
    return component
  }
  const smallPicture = picture('small', 64)
  const bigPicture = picture('big', 80)
  const slots = variantSet('Slot', 'slot:size')
  const slot = (value: string, side: number, shown: typeof smallPicture, inner: number) => {
    const component = graph.createNode('COMPONENT', slots.id, {
      name: `Size=${value}`,
      width: side,
      height: side,
      componentPropertyValues: { Size: value }
    })
    const copy = expectDefined(graph.createInstance(shown.id, component.id, { name: 'Picture' }))
    graph.updateNode(copy.id, {
      width: inner,
      height: inner,
      horizontalConstraint: 'SCALE',
      verticalConstraint: 'SCALE'
    })
    recordInstanceOverride(graph, copy.id, ['width', 'height'])
    return component
  }
  const smallSlot = slot('sm', 64, smallPicture, 60)
  const largeSlot = slot('lg', 76, bigPicture, 76)
  const card = graph.createNode('COMPONENT', page, { name: 'Card', width: 64, height: 64 })
  expectDefined(
    graph.createInstance(smallSlot.id, card.id, {
      name: 'Slot',
      variantBindings: { 'slot:size': size.id }
    })
  )
  const placed = expectDefined(graph.createInstance(card.id, page, { x: 500 }))
  const placedSlot = () => expectDefined(graph.getChildren(placed.id)[0])
  const placedPicture = () => expectDefined(graph.getChildren(placedSlot().id)[0])
  const setMode = (modeId: string) =>
    editor.updateNodeWithUndo(placed.id, { variableModes: { [density.id]: modeId } })
  return {
    editor,
    graph,
    density,
    roomy,
    bigPicture,
    largeSlot,
    card,
    placed,
    placedSlot,
    placedPicture,
    setMode
  }
}

describe('a nested instance a mode switch swaps along with its variant', () => {
  test('takes the size its layer has in the variant the mode shows', () => {
    const { graph, roomy, bigPicture, placedPicture, setMode } = slottedCard()

    setMode(roomy)

    expect([placedPicture().width, placedPicture().height]).toEqual([76, 76])
    expect(instanceMainComponent(graph, placedPicture())?.id).toBe(bigPicture.id)
  })

  test('takes the small size back when the mode switches back', () => {
    const { density, roomy, placedPicture, setMode } = slottedCard()

    setMode(roomy)
    setMode(density.defaultModeId)

    expect([placedPicture().width, placedPicture().height]).toEqual([60, 60])
  })

  test('undoing the mode switch brings the small size back', () => {
    const { editor, roomy, placedPicture, setMode } = slottedCard()

    setMode(roomy)
    editor.undo.undo()

    expect([placedPicture().width, placedPicture().height]).toEqual([60, 60])
  })

  test('keeps a size the enclosing component sets on the nested instance', () => {
    const { editor, graph, card, placed, roomy, placedPicture, setMode } = slottedCard()
    editor.updateNodeWithUndo(pictureIn(graph, card).id, { width: 50, height: 50 })
    graph.syncInstance(placed.id)

    setMode(roomy)

    expect([placedPicture().width, placedPicture().height]).toEqual([50, 50])
  })

  test('keeps a size the enclosing component sets when that component sits in another', () => {
    const { editor, graph, card, density, roomy } = slottedCard()
    editor.updateNodeWithUndo(pictureIn(graph, card).id, { width: 50, height: 50 })
    const cardInScreen = placedInScreen(graph, editor.state.currentPageId, card)

    editor.updateNodeWithUndo(cardInScreen.parentId ?? '', {
      variableModes: { [density.id]: roomy }
    })

    const picture = pictureIn(graph, expectDefined(graph.getNode(cardInScreen.id)))
    expect([picture.width, picture.height]).toEqual([50, 50])
  })

  test('takes the new layer size when the enclosing component sits in another', () => {
    const { editor, graph, card, density, roomy } = slottedCard()
    const cardInScreen = placedInScreen(graph, editor.state.currentPageId, card)

    editor.updateNodeWithUndo(cardInScreen.parentId ?? '', {
      variableModes: { [density.id]: roomy }
    })

    const picture = pictureIn(graph, expectDefined(graph.getNode(cardInScreen.id)))
    expect([picture.width, picture.height]).toEqual([76, 76])
  })

  test('keeps the binding mark of a variable the enclosing component binds instead', () => {
    const { graph, card, placed, largeSlot, roomy, placedPicture, setMode } = slottedCard()
    const colors = graph.createCollection('Colors')
    const first = graph.createVariable('First', 'COLOR', colors.id, RED)
    const second = graph.createVariable('Second', 'COLOR', colors.id, BLUE)
    const smallSlot = expectDefined(graph.getNode(slotIn(graph, card).componentId ?? ''))
    for (const variant of [smallSlot, largeSlot]) {
      bindFill(graph, expectDefined(graph.getChildren(variant.id)[0]).id, first.id)
    }
    graph.syncInstance(slotIn(graph, card).id)
    const pictureInCard = pictureIn(graph, card)
    graph.bindVariable(pictureInCard.id, FILL_COLOR, second.id)
    recordInstanceOverride(graph, pictureInCard.id, [FILL_COLOR_OVERRIDE])
    graph.syncInstance(placed.id)

    setMode(roomy)

    expect(placedPicture().boundVariables[FILL_COLOR]).toBe(second.id)
    const recorded = recordedFor(placed, placedPicture().id)
    expect(recorded?.has(FILL_COLOR_OVERRIDE)).toBe(true)
  })

  test('a nested instance the enclosing component swapped by hand takes the new layer size', () => {
    const { graph, card, placed, bigPicture, roomy, placedPicture, setMode } = slottedCard()
    graph.swapInstanceComponent(pictureIn(graph, card).id, bigPicture.id)
    graph.syncInstance(placed.id)

    setMode(roomy)

    expect([placedPicture().width, placedPicture().height]).toEqual([76, 76])
  })

  test('a nested swap by hand keeps the size the instance showed, as before', () => {
    const { graph, largeSlot, placedSlot, placedPicture } = slottedCard()

    graph.swapInstanceComponent(placedSlot().id, largeSlot.id)

    expect([placedPicture().width, placedPicture().height]).toEqual([60, 60])
  })
})

function dotInHolder() {
  const editor = createEditor()
  const { graph } = editor
  const page = editor.state.currentPageId
  const density = graph.createCollection('Density')
  const roomy = expectDefined(graph.createMode(density.id, 'Roomy'))
  const size = graph.createVariable('Size', 'STRING', density.id, 'sm')
  size.valuesByMode[roomy] = 'lg'
  const side = graph.createVariable('Side', 'FLOAT', density.id, 48)
  side.valuesByMode[roomy] = 56
  const dots = graph.createNode('COMPONENT_SET', page, {
    name: 'Dot',
    componentPropertyDefinitions: [
      { id: 'dot:size', name: 'Size', type: 'VARIANT', defaultValue: '' }
    ]
  })
  const dot = (value: string, length: number) =>
    graph.createNode('COMPONENT', dots.id, {
      name: `Size=${value}`,
      width: length,
      height: length,
      componentPropertyValues: { Size: value }
    })
  const smallDot = dot('sm', 48)
  const largeDot = dot('lg', 56)
  const card = graph.createNode('COMPONENT', page, { name: 'Card', width: 100, height: 100 })
  const holder = graph.createNode('FRAME', card.id, {
    name: 'Holder',
    width: 48,
    height: 48,
    boundVariables: { width: side.id, height: side.id }
  })
  const dotInCard = expectDefined(
    graph.createInstance(smallDot.id, holder.id, {
      name: 'Dot',
      horizontalConstraint: 'STRETCH',
      verticalConstraint: 'STRETCH',
      variantBindings: { 'dot:size': size.id }
    })
  )
  recordInstanceOverride(graph, dotInCard.id, ['width', 'height'])
  const placed = expectDefined(graph.createInstance(card.id, page, { x: 500 }))
  const placedHolder = () => expectDefined(graph.getChildren(placed.id)[0])
  const placedDot = () => expectDefined(graph.getChildren(placedHolder().id)[0])
  const setMode = (modeId: string) =>
    editor.updateNodeWithUndo(placed.id, { variableModes: { [density.id]: modeId } })
  return { graph, density, roomy, largeDot, placedHolder, placedDot, setMode }
}

describe('a nested instance that keeps its own size through a mode swap', () => {
  test('stretches with the frame the mode resizes, as in Figma', () => {
    const { graph, roomy, largeDot, placedHolder, placedDot, setMode } = dotInHolder()

    setMode(roomy)

    expect([placedHolder().width, placedHolder().height]).toEqual([56, 56])
    expect(instanceMainComponent(graph, placedDot())?.id).toBe(largeDot.id)
    expect([placedDot().width, placedDot().height]).toEqual([56, 56])
  })

  test('shrinks back with the frame when the mode switches back', () => {
    const { density, roomy, placedDot, setMode } = dotInHolder()

    setMode(roomy)
    const grown = [placedDot().width, placedDot().height]
    setMode(density.defaultModeId)

    expect(grown).toEqual([56, 56])
    expect([placedDot().width, placedDot().height]).toEqual([48, 48])
  })
})
