import { describe, expect, test } from 'bun:test'

import { instanceMainComponent, recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditor } from '#core/editor'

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
    const slotInCard = expectDefined(graph.getChildren(card.id)[0])
    const pictureInCard = expectDefined(graph.getChildren(slotInCard.id)[0])
    editor.updateNodeWithUndo(pictureInCard.id, { width: 50, height: 50 })
    graph.syncInstance(placed.id)

    setMode(roomy)

    expect([placedPicture().width, placedPicture().height]).toEqual([50, 50])
  })

  test('a nested swap by hand keeps the size the instance showed, as before', () => {
    const { graph, largeSlot, placedSlot, placedPicture } = slottedCard()

    graph.swapInstanceComponent(placedSlot().id, largeSlot.id)

    expect([placedPicture().width, placedPicture().height]).toEqual([60, 60])
  })
})
