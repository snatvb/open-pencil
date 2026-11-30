import { compact } from 'es-toolkit/array'
import { isEqual } from 'es-toolkit/predicate'

import type { ColorProfile, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { readIcon } from '@open-pencil/scene-graph/icons'
import { imageDataURL } from '@open-pencil/scene-graph/images'
import { shaderOfPaint } from '@open-pencil/scene-graph/shaders'

import { DesignTokens, type CSSModes } from '../tokens/references'
import type { DesignDocument, DesignElement, DesignNode, DesignStyleDeclaration } from '../types'
import {
  effectsToCSS,
  hasBlendedDropShadow,
  letterSpacingRoomCSS,
  letterSpacingToCSS,
  lineHeightToCSS,
  sumLengths,
  textEffectsToCSS,
  unblendedShadowsToCSS
} from './css'
import { addGridContainer } from './grid'
import {
  addBackground,
  addImageStyle,
  addStroke,
  strokeShadows,
  type FieldCSS
} from './paint-style'
import { becomeContainingBlock } from './position'
import { blendedShadowCarriers, paintAboveShadowCarriers } from './shadows'
import { addBoxSizing, addLayoutChild, layerBox } from './sizing'
import { addFlexGap, addPadding, addWrappedLines, flowDirection, paddingExtra } from './spacing'
import {
  addTextBox,
  addTextCase,
  addTextLines,
  insideRightToLeftFrame,
  textColor,
  textElementContent,
  uniformLetterSpacing
} from './text'

const DOM_CSS_PLUGIN_ID = 'open-pencil-dom-css'
const IMAGE_SOURCE_URL_KEY = 'image-source-url'

/**
 * Draws a vector-shaped layer as an inline `<svg>` element sized to the layer, from the
 * engine's own SVG export. dom-css cannot depend on that engine, so it comes in as an option.
 */
export type VectorElementRenderer = (graph: SceneGraph, node: SceneNode) => DesignElement | null

export interface SceneGraphToDesignOptions {
  rootId?: string
  includeSourceIds?: boolean
  /** Write variable-bound values as `var(--name)` where CSS resolves them as drawn. Default true. */
  tokens?: boolean
  /** Vector, boolean, star, polygon, and icon layers as inline SVG; without it they project as boxes. */
  vectorElement?: VectorElementRenderer
  /** Match the canvas to the pixel, as preview does, rather than write the CSS one would by hand. */
  canvasMetrics?: CanvasMetrics
  /** Hidden layers to project as shown, such as the tab panels a component reveals itself. */
  shown?: ReadonlySet<string>
  /** Whether roots keep their place in their parents; false for roots a host places, as islands. */
  placeRoots?: boolean
  /**
   * Where a drop shadow with a blend mode goes: on an element of its own that blends with the
   * page, or on the layer's `box-shadow` without its blend, as one layer's own CSS has it.
   */
  blendedShadows?: 'carriers' | 'inline'
}

/** What the canvas measures and CSS would work out differently. */
export interface CanvasMetrics {
  /** The line height of text with an automatic one, in pixels, when it has one for every line. */
  autoLineHeight: (node: SceneNode) => number | undefined
}

/** Layers whose shape only paths describe, which CSS boxes cannot draw. */
const VECTOR_SHAPES = new Set<SceneNode['type']>(['VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'POLYGON'])

/** What a box draws itself, which the SVG of a vector layer draws instead. */
const BOX_PAINT = /^(background|border|box-shadow|outline|filter)/

const px = (value: number) => `${value}px`

function nodeChildren(graph: SceneGraph, node: SceneNode): SceneNode[] {
  return node.childIds
    .map((id) => graph.getNode(id))
    .filter((child): child is SceneNode => child !== undefined)
}

function justifyContentToCSS(value: SceneNode['primaryAxisAlign']): string | undefined {
  if (value === 'CENTER') return 'center'
  if (value === 'MAX') return 'flex-end'
  if (value === 'SPACE_BETWEEN') return 'space-between'
  return undefined
}

/**
 * Cross-axis alignment of a container's children, or of one child. Auto layout starts children
 * at the start while flexbox stretches them, so start is written out: a child that hugs its
 * content keeps its own size.
 */
function alignToCSS(
  value: SceneNode['counterAxisAlign'] | SceneNode['layoutAlignSelf']
): string | undefined {
  if (value === 'MIN') return 'flex-start'
  if (value === 'CENTER') return 'center'
  if (value === 'MAX') return 'flex-end'
  if (value === 'STRETCH') return 'stretch'
  if (value === 'BASELINE') return 'baseline'
  return undefined
}

function addCornerRadii(style: DesignStyleDeclaration, node: SceneNode, css: FieldCSS): void {
  if (node.type === 'ELLIPSE') {
    style['border-radius'] = '50%'
    return
  }
  if (node.independentCorners) {
    const corners = [
      ['border-top-left-radius', 'topLeftRadius', node.topLeftRadius],
      ['border-top-right-radius', 'topRightRadius', node.topRightRadius],
      ['border-bottom-right-radius', 'bottomRightRadius', node.bottomRightRadius],
      ['border-bottom-left-radius', 'bottomLeftRadius', node.bottomLeftRadius]
    ] as const
    for (const [property, field, radius] of corners)
      if (radius > 0) style[property] = css(field, px(radius))
    return
  }

  if (node.cornerRadius > 0) style['border-radius'] = css('cornerRadius', px(node.cornerRadius))
}

/**
 * The shader a layer's fill draws, which the projection keeps as the shader rather than the
 * image of its still frame: the shader of its first fill, as the projection reads one fill.
 */
function layerShader(graph: SceneGraph, node: SceneNode): DesignElement['shader'] {
  const fill = node.fills.at(0)
  const shader = fill?.visible ? shaderOfPaint(node, fill) : null
  if (!shader) return undefined
  const bytes = graph.images.get(shader.image)
  const frame = bytes ? imageDataURL(bytes) : undefined
  return { preset: shader.preset, frame }
}

/** A shader layer contains what plays behind its content, beneath everything it holds. */
function addShaderLayerStyle(style: DesignStyleDeclaration): void {
  becomeContainingBlock(style)
  style.isolation = 'isolate'
}

function styleFromSceneNode(
  graph: SceneGraph,
  node: SceneNode,
  parent: SceneNode | undefined,
  css: FieldCSS,
  profile: ColorProfile,
  metrics: CanvasMetrics | undefined
): DesignStyleDeclaration {
  const style = layerBox(graph, node, parent, css, metrics !== undefined)
  addBackground(style, node, css, profile)
  addImageStyle(style, node)
  // An image covers an inset shadow, so its stroke stays a border.
  const shadows =
    metrics && tagNameForNode(node) !== 'img' ? strokeShadows(node, css, profile) : undefined
  if (!shadows) addStroke(style, node, css, profile)
  Object.assign(style, effectsToCSS(node.effects, css, profile))
  // The stroke paints over the layer's inner shadows, as on the canvas.
  if (shadows?.length) style['box-shadow'] = compact([...shadows, style['box-shadow']]).join(', ')
  if (node.opacity < 1) style.opacity = css('opacity', String(node.opacity))
  addCornerRadii(style, node, css)
  if (node.clipsContent) style.overflow = 'hidden'
  const alignSelf = alignToCSS(node.layoutAlignSelf)
  if (alignSelf) style['align-self'] = alignSelf

  addLayoutChild(style, graph, node, parent)
  // CSS inherits direction, so a left-to-right frame in a right-to-left one says so.
  if (node.layoutDirection === 'RTL') style.direction = 'rtl'
  else if (node.layoutDirection === 'LTR' && parent && flowDirection(graph, parent) === 'RTL')
    style.direction = 'ltr'

  const extra = paddingExtra(graph, node, metrics !== undefined, shadows !== undefined)
  if (node.layoutMode === 'GRID') {
    addGridContainer(style, node, css)
    addPadding(style, node, css, extra)
  } else if (node.layoutMode !== 'NONE') {
    style.display = 'flex'
    // Row is the flexbox default.
    if (node.layoutMode === 'VERTICAL') style['flex-direction'] = 'column'
    const justifyContent = justifyContentToCSS(node.primaryAxisAlign)
    const alignItems = alignToCSS(node.counterAxisAlign)
    if (justifyContent) style['justify-content'] = justifyContent
    if (alignItems) style['align-items'] = alignItems
    if (node.layoutWrap === 'WRAP') style['flex-wrap'] = 'wrap'
    addWrappedLines(style, node)
    addFlexGap(style, node, css)
    addPadding(style, node, css, extra)
  }

  addBoxSizing(style)
  return style
}

function styleFromTextNode(
  graph: SceneGraph,
  node: SceneNode,
  parent: SceneNode | undefined,
  css: FieldCSS,
  profile: ColorProfile,
  metrics: CanvasMetrics | undefined,
  inheritsRightToLeft: boolean
): DesignStyleDeclaration {
  const style = layerBox(graph, node, parent, css, metrics !== undefined)
  addLayoutChild(style, graph, node, parent)
  addTextBox(style, node, parent, inheritsRightToLeft)
  style.color = textColor(node, css, profile)
  style['font-family'] = node.fontFamily
  style['font-size'] = css('fontSize', px(node.fontSize))
  style['font-weight'] = String(node.fontWeight)
  if (node.italic) style['font-style'] = 'italic'
  if (node.lineHeight !== null) {
    style['line-height'] = css('lineHeight', lineHeightToCSS(node.lineHeight))
  } else {
    const auto = metrics?.autoLineHeight(node)
    if (auto !== undefined) style['line-height'] = px(auto)
  }
  const spacing = css('letterSpacing', letterSpacingToCSS(node.letterSpacing))
  if (node.letterSpacing.value !== 0) style['letter-spacing'] = spacing
  // The spacing after a line's last letter needs room only when one spacing ends every line.
  const ending = uniformLetterSpacing(node)
  if (ending && ending.value !== 0) {
    const written = isEqual(ending, node.letterSpacing) ? spacing : letterSpacingToCSS(ending)
    // The room's margin joins a negative gap's overlap on the same side.
    const overlap = Object.hasOwn(style, 'margin-right') ? style['margin-right'] : undefined
    Object.assign(style, letterSpacingRoomCSS(ending, written, style))
    if (overlap !== undefined) style['margin-right'] = sumLengths(overlap, style['margin-right'])
  }
  if (node.opacity < 1) style.opacity = css('opacity', String(node.opacity))
  Object.assign(style, textEffectsToCSS(node.effects, css, profile))
  if (node.textDecoration !== 'NONE') {
    style['text-decoration-line'] =
      node.textDecoration === 'UNDERLINE' ? 'underline' : 'line-through'
  }
  addTextCase(style, node)
  addTextLines(style, node)
  return style
}

function imageSourceURL(node: SceneNode): string | undefined {
  return node.pluginData.find(
    (entry) => entry.pluginId === DOM_CSS_PLUGIN_ID && entry.key === IMAGE_SOURCE_URL_KEY
  )?.value
}

function attrsForNode(
  graph: SceneGraph,
  node: SceneNode,
  includeSourceIds: boolean
): Record<string, string> {
  const attrs: Record<string, string> = includeSourceIds
    ? { 'data-open-pencil-node-id': node.id }
    : {}
  const sourceURL = imageSourceURL(node)
  if (sourceURL) attrs.src = sourceURL
  const fill = node.fills.at(0)
  if (fill?.type !== 'IMAGE' || !fill.imageHash || shaderOfPaint(node, fill)) return attrs
  const bytes = graph.images.get(fill.imageHash)
  if (!bytes) return attrs
  return { ...attrs, src: imageDataURL(bytes) }
}

function tagNameForNode(node: SceneNode): string {
  if (node.type === 'SECTION') return 'section'
  const fill = node.fills.at(0)
  const image = fill?.type === 'IMAGE' && !shaderOfPaint(node, fill)
  if ((image || imageSourceURL(node)) && node.childIds.length === 0) return 'img'
  return 'div'
}

interface ProjectionContext {
  graph: SceneGraph
  includeSourceIds: boolean
  tokens: DesignTokens | undefined
  vectorElement: VectorElementRenderer | undefined
  canvasMetrics: CanvasMetrics | undefined
  shown: ReadonlySet<string> | undefined
  placeRoots: boolean
  blendedShadows: 'carriers' | 'inline'
  carrierHolders: WeakSet<DesignNode>
  holdsCarrier: (node: DesignNode) => boolean
}

function paintAboveCarriers(
  context: ProjectionContext,
  element: DesignElement,
  children: readonly DesignNode[],
  hostCarries: boolean
): DesignElement {
  if (paintAboveShadowCarriers(children, hostCarries, context.holdsCarrier)) {
    context.carrierHolders.add(element)
  }
  return element
}

function carryBlendedShadows(
  node: SceneNode,
  style: DesignStyleDeclaration,
  css: FieldCSS,
  profile: ColorProfile
): DesignElement[] {
  const unblended = unblendedShadowsToCSS(node.effects, css, profile)
  if (unblended === undefined) {
    delete style['box-shadow']
  } else {
    style['box-shadow'] = unblended
  }
  becomeContainingBlock(style)
  return blendedShadowCarriers(node, css, profile)
}

/**
 * A vector layer as the renderer's `<svg>`, placed where the layer's box would be: its
 * position, size, opacity, and transform stay, and its paint is the SVG's, not the box's.
 */
function vectorDesignNode(
  context: ProjectionContext,
  node: SceneNode,
  attrs: Record<string, string>,
  style: DesignStyleDeclaration
): DesignElement | null {
  const drawn = context.vectorElement?.(context.graph, node)
  if (!drawn) return null
  const placement = Object.fromEntries(
    Object.entries(style).filter(([property]) => !BOX_PAINT.test(property))
  )
  return {
    ...drawn,
    attrs: { ...drawn.attrs, ...attrs },
    inlineStyle: { ...drawn.inlineStyle, ...placement },
    sourceSceneNodeId: node.id,
    sourceSceneNode: node
  }
}

// Clipping hides a carrier; a transform's or shader's stacking context keeps its blend inside.
function blendsShadowsWithPage(
  context: ProjectionContext,
  node: SceneNode,
  tagName: string,
  shader: DesignElement['shader']
): boolean {
  return (
    context.blendedShadows === 'carriers' &&
    !node.clipsContent &&
    node.rotation === 0 &&
    !shader &&
    tagName !== 'img'
  )
}

function blendedShadowsOnPage(
  context: ProjectionContext,
  node: SceneNode,
  layer: {
    tagName: string
    shader: DesignElement['shader']
    style: DesignStyleDeclaration
    css: FieldCSS
  }
): DesignElement[] | null {
  if (
    !hasBlendedDropShadow(node.effects) ||
    !blendsShadowsWithPage(context, node, layer.tagName, layer.shader)
  ) {
    return null
  }
  return carryBlendedShadows(node, layer.style, layer.css, context.graph.documentColorSpace)
}

function sceneNodeToDesignNode(
  context: ProjectionContext,
  node: SceneNode,
  inherited: CSSModes,
  root: boolean
): DesignNode | null {
  if ((!node.visible && !context.shown?.has(node.id)) || node.internalOnly) return null
  const { graph, includeSourceIds, tokens, canvasMetrics: metrics } = context
  // A root its host places is projected alone, as a page's top-level layer is.
  const placed = (!root || context.placeRoots) && node.parentId
  const parent = placed ? graph.getNode(placed) : undefined
  const entered = tokens?.enter(node, inherited, root)
  const modes = entered?.modes ?? inherited
  const attrs = { ...attrsForNode(graph, node, includeSourceIds), ...entered?.attrs }
  const css: FieldCSS = (field, literal) => tokens?.reference(node, field, modes) ?? literal
  const profile = graph.documentColorSpace

  if (node.type === 'TEXT') {
    const content = textElementContent(
      node,
      styleFromTextNode(
        graph,
        node,
        parent,
        css,
        profile,
        metrics,
        insideRightToLeftFrame(graph, node)
      ),
      profile
    )
    return {
      type: 'element',
      tagName: content.tagName,
      attrs,
      inlineStyle: content.style,
      sourceSceneNodeId: node.id,
      sourceSceneNode: node,
      children: content.children
    }
  }

  // An icon is one drawing, however many paths it has.
  if (VECTOR_SHAPES.has(node.type) || readIcon(node)) {
    const vector = vectorDesignNode(
      context,
      node,
      attrs,
      styleFromSceneNode(graph, node, parent, css, profile, metrics)
    )
    if (vector) return vector
  }

  const children = nodeChildren(graph, node)
    .map((child) => sceneNodeToDesignNode(context, child, modes, false))
    .filter((child): child is DesignNode => child !== null)

  if (node.type === 'CANVAS') {
    const page: DesignElement = {
      type: 'element',
      tagName: 'main',
      attrs,
      sourceSceneNodeId: node.id,
      sourceSceneNode: node,
      children
    }
    return paintAboveCarriers(context, page, children, false)
  }

  const shader = layerShader(graph, node)
  const tagName = tagNameForNode(node)
  const style = styleFromSceneNode(graph, node, parent, css, profile, metrics)
  if (shader) addShaderLayerStyle(style)
  const shadowCarriers = blendedShadowsOnPage(context, node, { tagName, shader, style, css })
  const element: DesignElement = {
    type: 'element',
    tagName,
    attrs,
    inlineStyle: style,
    sourceSceneNodeId: node.id,
    sourceSceneNode: node,
    children: shadowCarriers ? [...shadowCarriers, ...children] : children,
    shader
  }
  return paintAboveCarriers(context, element, children, shadowCarriers !== null)
}

function projectionContext(
  graph: SceneGraph,
  {
    includeSourceIds = true,
    tokens = true,
    placeRoots = true,
    blendedShadows = 'carriers',
    ...rest
  }: SceneGraphToDesignOptions
): ProjectionContext {
  const { vectorElement, canvasMetrics, shown } = rest
  const designTokens = tokens ? new DesignTokens(graph) : undefined
  const carrierHolders = new WeakSet<DesignNode>()
  return {
    graph,
    includeSourceIds,
    tokens: designTokens,
    vectorElement,
    canvasMetrics,
    shown,
    placeRoots,
    blendedShadows,
    carrierHolders,
    holdsCarrier: (node) => carrierHolders.has(node)
  }
}

export function sceneGraphToDesignDocument(
  graph: SceneGraph,
  options: SceneGraphToDesignOptions = {}
): DesignDocument {
  const root = graph.getNode(options.rootId ?? graph.rootId)
  const context = projectionContext(graph, options)
  const modes = context.tokens?.defaultModes() ?? new Map<string, string>()
  const children = root
    ? nodeChildren(graph, root)
        .map((child) => sceneNodeToDesignNode(context, child, modes, true))
        .filter((child): child is DesignNode => child !== null)
    : []
  paintAboveShadowCarriers(children, false, context.holdsCarrier)
  return { type: 'document', sourceGraph: graph, tokens: context.tokens, children }
}

/** Project one node, including its own box, instead of the children of a root. */
export function sceneNodeToDesignDocument(
  graph: SceneGraph,
  nodeId: string,
  options: Omit<SceneGraphToDesignOptions, 'rootId'> = {}
): DesignDocument {
  return sceneNodesToDesignDocument(graph, [nodeId], options)
}

/**
 * Project several nodes, each with its own box, as one document: the tokens any of them
 * references are the document's, so its stylesheet defines them all.
 */
export function sceneNodesToDesignDocument(
  graph: SceneGraph,
  nodeIds: readonly string[],
  options: Omit<SceneGraphToDesignOptions, 'rootId'> = {}
): DesignDocument {
  const context = projectionContext(graph, options)
  const modes = context.tokens?.defaultModes() ?? new Map<string, string>()
  const children = nodeIds.flatMap((id) => {
    const node = graph.getNode(id)
    const projected = node ? sceneNodeToDesignNode(context, node, modes, true) : null
    return projected ? [projected] : []
  })
  paintAboveShadowCarriers(children, false, context.holdsCarrier)
  return { type: 'document', sourceGraph: graph, tokens: context.tokens, children }
}

export type { SceneGraphToDesignOptions as ToDesignDocumentOptions }
