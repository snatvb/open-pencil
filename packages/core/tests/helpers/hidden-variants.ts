import { savedRecord } from '#core-tests/helpers/fig/saved-records'
import { sortBy } from 'es-toolkit/array'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { symbolOverridesOf } from '@open-pencil/fig/instance-overrides'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { Effect, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  getLayerOverride,
  setLayerOverride,
  showNoComponent
} from '@open-pencil/scene-graph/instances'
import { missingComponentSwap } from '@open-pencil/scene-graph/instances/overrides'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditor } from '#core/editor'
import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'

export type Scale = 'tight' | 'loose' | 'wide'

const SCALES: readonly Scale[] = ['tight', 'loose', 'wide']
const GREY = { r: 0.5, g: 0.5, b: 0.5, a: 1 }
const BLUE = { r: 0, g: 0, b: 1, a: 1 }
const WIDTHS: Record<Scale, number> = { tight: 40, loose: 80, wide: 120 }

export function shadowOf(color: Color): Effect {
  return {
    type: 'DROP_SHADOW',
    color,
    offset: { x: 0, y: 2 },
    radius: 4,
    spread: 0,
    visible: true,
    blendMode: 'NORMAL'
  }
}

function icon(graph: SceneGraph, page: string, name: string, x: number, drawn: string) {
  const component = graph.createNode('COMPONENT', page, {
    name,
    x,
    y: 400,
    width: 10,
    height: 10,
    componentPropertyDefinitions: [
      { id: `9:${x}`, name: 'Title', type: 'TEXT', defaultValue: name }
    ]
  })
  graph.createNode('RECTANGLE', component.id, { name: drawn, width: 10, height: 10 })
  graph.createNode('TEXT', component.id, {
    name: `${name} title`,
    text: name,
    componentPropertyReferences: [{ propertyId: `9:${x}`, field: 'TEXT' }]
  })
  return component
}

function drawVariants(graph: SceneGraph, page: string, star: SceneNode, ink: string) {
  const set = graph.createNode('COMPONENT_SET', page, {
    name: 'Chip',
    componentPropertyDefinitions: [
      { id: '9:1', name: 'Scale', type: 'VARIANT', defaultValue: 'tight' }
    ]
  })
  return SCALES.map((scale, index) => {
    const variant = graph.createNode('COMPONENT', set.id, {
      name: `Scale=${scale}`,
      y: index * 60,
      width: WIDTHS[scale],
      height: 40,
      componentPropertyValues: { Scale: scale }
    })
    graph.createNode('RECTANGLE', variant.id, {
      name: 'Background',
      width: WIDTHS[scale],
      height: 40
    })
    const own = (name: string) => `${name} ${scale}`
    graph.createNode('RECTANGLE', variant.id, {
      name: own('Badge'),
      width: 4,
      height: 4,
      fills: [{ type: 'SOLID', color: GREY, opacity: 1, visible: true }]
    })
    const tag = graph.createNode('RECTANGLE', variant.id, {
      name: own('Tag'),
      width: 5,
      height: 5,
      fills: [{ type: 'SOLID', color: BLUE, opacity: 1, visible: true }],
      effects: [shadowOf(BLUE)]
    })
    graph.bindVariable(tag.id, 'fills/0/color', ink)
    graph.bindVariable(tag.id, 'effects/0/color', ink)
    graph.createNode('TEXT', variant.id, {
      name: own('Caption'),
      text: 'Default',
      width: 40,
      height: 10
    })
    expectDefined(graph.createInstance(star.id, variant.id, { name: own('Mark') }))
    return variant
  })
}

export function hiddenLayers(depth: number) {
  const editor = createEditor()
  const { graph } = editor
  const page = editor.state.currentPageId
  const density = graph.createCollection('Density')
  graph.renameMode(density.id, density.defaultModeId, 'tight')
  const scale = graph.createVariable('Scale', 'STRING', density.id, 'tight')
  for (const name of SCALES.slice(1)) {
    scale.valuesByMode[expectDefined(graph.createMode(density.id, name))] = name
  }
  const theme = graph.createCollection('Theme')
  graph.renameMode(theme.id, theme.defaultModeId, 'Light')
  expectDefined(graph.createMode(theme.id, 'Dark'))
  graph.createVariable('Fade', 'FLOAT', theme.id, 50)
  const ink = graph.createVariable('Ink', 'COLOR', theme.id, BLUE)
  const star = icon(graph, page, 'Star', 600, 'Ray')
  icon(graph, page, 'Moon', 700, 'Crescent')
  const [tight] = drawVariants(graph, page, star, ink.id)
  let component = tight
  for (let level = depth; level > 0; level--) {
    const wrapper = graph.createNode('COMPONENT', page, {
      name: `Card ${level}`,
      x: level * 1000,
      width: 200,
      height: 100
    })
    expectDefined(
      graph.createInstance(component.id, wrapper.id, {
        name: `Inner ${level}`,
        ...(component === tight ? { variantBindings: { '9:1': scale.id } } : {})
      })
    )
    component = wrapper
  }
  const host = graph.createNode('FRAME', page, { name: 'Host', x: 5000, width: 300, height: 300 })
  expectDefined(
    graph.createInstance(component.id, host.id, {
      name: 'Placed',
      ...(depth === 0 ? { variantBindings: { '9:1': scale.id } } : {})
    })
  )
  return sceneOf(editor)
}

export type HiddenLayers = ReturnType<typeof sceneOf>

export function sceneOf(editor: ReturnType<typeof createEditor>, within?: string) {
  const { graph } = editor
  const layerOf = (nodes: Iterable<SceneNode>, name: string) =>
    [...nodes].find((node) => node.name === name)
  const named = (name: string) => {
    const root = within === undefined ? undefined : layerOf(graph.getAllNodes(), within)
    const inside = root ? graph.flattenTree(root.id).map(({ node }) => node) : []
    return expectDefined(layerOf(inside, name) ?? layerOf(graph.getAllNodes(), name), name)
  }
  const collection = (name: string) =>
    expectDefined([...graph.variableCollections.values()].find((item) => item.name === name))
  const modeNamed = (name: string, mode: string) =>
    expectDefined(collection(name).modes.find((item) => item.name === mode)).modeId
  const placed = () => named('Placed')
  const layers = () => graph.flattenTree(placed().id).map(({ node }) => node)
  const shownScale = (): Scale => {
    const background = expectDefined(layers().find(({ name }) => name === 'Background'))
    return expectDefined(
      SCALES.find((scale) => WIDTHS[scale] * placed().componentScale === background.width)
    )
  }
  const layer = (name: string) =>
    expectDefined(
      layers().find((node) => node.name === name || node.name === `${name} ${shownScale()}`),
      name
    )
  const change = (name: string, changes: Partial<SceneNode>) =>
    editor.updateNodeWithUndo(layer(name).id, changes)
  return {
    editor,
    graph,
    named,
    placed,
    layer,
    layers,
    change,
    shownScale,
    show: (scale: Scale) =>
      editor.updateNodeWithUndo(named('Host').id, {
        variableModes: { [collection('Density').id]: modeNamed('Density', scale) }
      }),
    look: () =>
      layers().map((node) => [
        node.type,
        node.name,
        node.x,
        node.y,
        node.width,
        node.height,
        node.visible,
        node.opacity,
        node.text,
        node.fills,
        node.effects,
        Object.entries(node.boundVariables).map(([field, id]) => [
          field,
          graph.variables.get(id)?.name
        ])
      ]),
    swap: (name: string, component: string) =>
      graph.swapInstanceComponent(layer(name).id, named(component).id, { keepName: true }),
    swapToMissing: (name: string) => {
      const copy = layer(name)
      showNoComponent(graph, copy)
      setLayerOverride(
        graph,
        copy,
        'componentId',
        missingComponentSwap({ sessionID: 99, localID: 77 })
      )
    },
    recordedSwap: (name: string) => getLayerOverride(graph, layer(name), 'componentId'),
    iconComponent: () => {
      const icon = expectDefined(layers().findLast(({ type }) => type === 'INSTANCE'))
      return graph.getNode(icon.componentId ?? '')?.name
    },
    assign: (name: string, property: string, value: string) => {
      const copy = layer(name)
      const definition = expectDefined(
        graph
          .getNode(copy.componentId ?? '')
          ?.componentPropertyDefinitions.find((item) => item.name === property)
      )
      editor.setInstanceComponentProperty(copy.id, definition.id, value)
    },
    pickMode: (name: string, mode: string) =>
      change(name, { variableModes: { [collection('Theme').id]: modeNamed('Theme', mode) } }),
    pickedMode: (name: string) => {
      const theme = collection('Theme')
      return theme.modes.find(({ modeId }) => modeId === layer(name).variableModes[theme.id])?.name
    },
    bind: (name: string, field: string, variable: string) =>
      editor.bindVariable(layer(name).id, field, variableNamed(graph, variable)),
    unbind: (name: string, field: string) => editor.unbindVariable(layer(name).id, field),
    boundTo: (name: string, field: string) =>
      graph.variables.get(layer(name).boundVariables[field] ?? '')?.name
  }
}

function variableNamed(graph: SceneGraph, name: string): string {
  return expectDefined([...graph.variables.values()].find((variable) => variable.name === name)).id
}

export async function savedBytes({ graph }: Pick<HiddenLayers, 'graph'>): Promise<Uint8Array> {
  return exportFigFile(graph)
}

export async function savedWhole({ graph }: Pick<HiddenLayers, 'graph'>): Promise<Uint8Array> {
  releaseFigArchive(graph)
  return exportFigFile(graph)
}

export async function opened(bytes: Uint8Array, within?: string): Promise<HiddenLayers> {
  return sceneOf(createEditor({ graph: await parseFigFile(bytes.slice().buffer) }), within)
}

export async function openedAgain(scene: Pick<HiddenLayers, 'graph'>): Promise<HiddenLayers> {
  return opened(await savedBytes(scene))
}

export function savedLayerClaims(bytes: Uint8Array) {
  const claims = symbolOverridesOf(savedRecord(bytes, 'Placed')).filter(
    ({ guidPath }) => (guidPath?.guids?.length ?? 0) > 1
  )
  return sortBy(claims, [({ guidPath }) => guidPath?.guids?.map(guidToString).join('/')])
}
