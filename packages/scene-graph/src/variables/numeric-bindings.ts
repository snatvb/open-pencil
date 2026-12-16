import { isEqual } from 'es-toolkit/predicate'

import type { SceneGraph } from '../graph'
import { hasInstanceOverride } from '../instances/enclosing-overrides'
import { instanceScaleFactors } from '../scaling/levels'
import { isTextStyleLength } from '../scaling/node'
import { scaledThroughFloat32 } from '../scaling/precision'
import { pixelLength } from '../text/lengths'
import type { SceneNode, StyleRun, TextLength } from '../types'
import { NUMERIC_FIELDS } from './fields'
import { refreshedRunFills } from './paints'
import { layerBoundNumber } from './scale'
import { boundSizeChanges, isSizeField } from './size'
import {
  createStyleBindingLookup,
  effectiveBoundVariables,
  effectiveRunBoundVariables,
  inheritedTextStyleBindings,
  type TextStyleLookup,
  type VariableBindings
} from './style-bindings'

/** Fields a bound number sets as a length in pixels, as Figma's do, whatever unit they held. */
const TEXT_LENGTH_FIELDS: ReadonlySet<string> = new Set(['lineHeight', 'letterSpacing'])

/** Fields of a range of characters a bound number gives its value; the rest need fonts loaded. */
export const NUMERIC_RUN_FIELDS = ['fontSize', 'fontWeight', 'letterSpacing', 'lineHeight'] as const
const NUMERIC_TEXT_FIELDS: ReadonlySet<string> = new Set(NUMERIC_RUN_FIELDS)

export function resolvesToNumber(field: string): boolean {
  return NUMERIC_FIELDS.has(field) || NUMERIC_TEXT_FIELDS.has(field)
}

/** A bound number as the field stores it. */
export function boundNumberValue(field: string, value: number): number | TextLength {
  return TEXT_LENGTH_FIELDS.has(field) ? pixelLength(value) : value
}

/**
 * The values a node's numeric bindings resolve to in its mode, in scene units, for the fields
 * whose stored value differs. A width or height an instance overrides keeps its own value.
 */
export function resolvedNumericBindings(
  graph: SceneGraph,
  node: SceneNode,
  styles: TextStyleLookup = createStyleBindingLookup(graph)
): Partial<SceneNode> {
  const styleBound = inheritedTextStyleBindings(node, styles)
  return resolvedNumbers(graph, node, effectiveBoundVariables(node, styles), styleBound)
}

export function resolvedNumbers(
  graph: SceneGraph,
  node: SceneNode,
  bindings: VariableBindings,
  styleBound: VariableBindings
): Partial<SceneNode> {
  const updates: Partial<SceneNode> = {}
  for (const [field, variableId] of Object.entries(bindings)) {
    if (!resolvesToNumber(field)) continue
    if (isSizeField(field) && hasInstanceOverride(graph, node.id, field)) {
      continue
    }
    const value = graph.resolveNumberVariableForNode(node.id, variableId)
    if (value === undefined || !Number.isFinite(value)) continue
    const effective = layerBoundNumber(graph, node, field, value, field in styleBound)
    if (!Number.isFinite(effective)) continue
    const next = boundNumberValue(
      field,
      field === 'opacity' ? Math.max(0, Math.min(1, effective)) : effective
    )
    if (!isEqual(node[field as keyof SceneNode], next)) Object.assign(updates, { [field]: next })
  }
  const overridden = (field: string) => hasInstanceOverride(graph, node.id, field)
  return { ...updates, ...boundSizeChanges(graph, node, updates, bindings, overridden) }
}

type RunHolder = Pick<SceneNode, 'id' | 'styleRuns' | 'componentScale'>

/**
 * The runs a text's character bindings resolve to in its mode, when a bound number or a bound
 * colour of a range's own fills differs from what its characters hold. Bound font families and
 * styles are left as stored, as the text's own.
 */
export function resolvedRunBindings(
  graph: SceneGraph,
  node: RunHolder,
  styles: TextStyleLookup = createStyleBindingLookup(graph)
): Pick<Partial<SceneNode>, 'styleRuns'> {
  const resolved = resolvedRuns(graph, node, (run) => effectiveRunBoundVariables(run, styles))
  const runs = resolved.styleRuns ?? node.styleRuns
  let painted: StyleRun[] | undefined
  for (const [index, run] of runs.entries()) {
    const fills = refreshedRunFills(graph, node.id, run.style)
    if (!fills) continue
    painted ??= [...runs]
    painted[index] = { ...run, style: { ...run.style, fills } }
  }
  return painted ? { styleRuns: painted } : resolved
}

export function resolvedRuns(
  graph: SceneGraph,
  node: RunHolder,
  runBindings: (run: StyleRun) => VariableBindings
): Pick<Partial<SceneNode>, 'styleRuns'> {
  let factors: number[] | undefined
  // The holder may carry a scale a sync is about to give the layer.
  const levels = () => {
    const placed = graph.getNode(node.id)
    factors ??= placed
      ? instanceScaleFactors(graph, { ...placed, componentScale: node.componentScale })
      : [node.componentScale]
    return factors
  }
  const styleRuns = node.styleRuns.map((run): StyleRun => {
    const bound = runBindings(run)
    let style = run.style
    for (const field of NUMERIC_RUN_FIELDS) {
      const variableId = bound[field]
      if (!variableId) continue
      const value = graph.resolveNumberVariableForNode(node.id, variableId)
      if (value === undefined || !Number.isFinite(value)) continue
      const scaled = isTextStyleLength(field) ? scaledThroughFloat32(value, levels()) : value
      const next = boundNumberValue(field, scaled)
      if (isEqual(style[field], next)) continue
      style = { ...style, [field]: next }
    }
    return style === run.style ? run : { ...run, style }
  })
  const changed = styleRuns.some((run, index) => run !== node.styleRuns[index])
  return changed ? { styleRuns } : {}
}
