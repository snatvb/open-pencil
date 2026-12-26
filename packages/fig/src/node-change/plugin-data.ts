import { omit } from 'es-toolkit/object'

import type { NodeChange, PluginData, PluginRelaunchData } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type {
  PluginDataEntry,
  PluginRelaunchDataEntry,
  SceneNode,
  VectorNetwork
} from '@open-pencil/scene-graph'
import {
  SHAPE_ADDRESS,
  shapeTrackData,
  shapeTrackOfData,
  type KeyframeTrack
} from '@open-pencil/scene-graph/motion'
import {
  hasPluginData,
  OPEN_PENCIL_PLUGIN_DATA,
  OPEN_PENCIL_PLUGIN_ID,
  withPluginData,
  type PluginDataField
} from '@open-pencil/scene-graph/plugin-data'
import type { GUID, Rect } from '@open-pencil/scene-graph/primitives'
import { effectBindingTarget, paintBindingTarget } from '@open-pencil/scene-graph/variables'

import {
  consumptionEntryFields,
  resolveTextStyleConsumptionEntry,
  resolveVariableConsumptionEntry,
  variableConsumptionEntries,
  referencesVariable
} from './variable/bindings'
import { effectBindingsFromKiwi } from './variable/effects'
import { staticVariableData } from './variable/expression'

const { boundVariables, libraryLayer, librarySource, shapeTrack, textPathBox } =
  OPEN_PENCIL_PLUGIN_DATA

/** An OpenPencil plugin-data value on a record read from a `.fig` file. */
export function readNodeChangePluginData<T>(
  nc: Pick<NodeChange, 'pluginData'>,
  field: PluginDataField<T>
): T | undefined {
  return field.decode(
    nc.pluginData?.find(
      (entry) => entry.pluginID === OPEN_PENCIL_PLUGIN_ID && entry.key === field.key
    )?.value
  )
}

/**
 * textPathBox is OpenPencil-only state (the node-local rect the TEXT_PATH
 * layout path maps onto, after import-time box expansion and resize scaling).
 * The Kiwi schema has no home for it, and reconstructing it from an expanded,
 * resized node is ambiguous — persist it as plugin data so save/reopen keeps
 * reflow anchored correctly. A node still saved in its Figma box gets none: the
 * reader rebuilds the box from that, and this one, in the expanded node's
 * coordinates, would shift the path off the lettering a second time.
 */
export function applyTextPathBoxPluginData(
  node: {
    textPathBox: Rect | null
    pluginData: PluginDataEntry[]
  },
  savedInFigmaBox: boolean
): void {
  if (!node.textPathBox) return
  node.pluginData = withPluginData(
    node.pluginData,
    textPathBox,
    savedInFigmaBox ? undefined : node.textPathBox
  )
}

/**
 * A vector layer's shape track, which a `.fig` has no field for, kept as plugin data beside it:
 * Figma shows the layer's own path, its first shape. Each keyframe keeps its whole path, so a track
 * whose shapes no longer fit the path, as after a point was added, is kept too. An easing variable
 * is named by the ID it has in the file, as it reads back. A layer with no track keeps no entry.
 */
export function applyShapeTrackPluginData(
  node: Pick<SceneNode, 'keyframeTracks' | 'pluginData'>,
  varIdToGuid?: ReadonlyMap<string, GUID>
): void {
  const track = node.keyframeTracks[SHAPE_ADDRESS] as KeyframeTrack | undefined
  const fileId = (id: string) => {
    const guid = varIdToGuid?.get(id)
    return guid ? guidToString(guid) : id
  }
  const data = track && shapeTrackData(track, fileId)
  if (data || hasPluginData(node.pluginData, shapeTrack))
    node.pluginData = withPluginData(node.pluginData, shapeTrack, data ?? undefined)
}

/** The shape track a record keeps beside its path, put on `own`, its path as read. */
export function extractShapeTrack(nc: NodeChange, own: VectorNetwork | null): KeyframeTrack | null {
  const data = readNodeChangePluginData(nc, shapeTrack)
  return data ? shapeTrackOfData(data, own) : null
}

export function extractTextPathBox(nc: NodeChange): Rect | null {
  return readNodeChangePluginData(nc, textPathBox) ?? null
}

export function extractBoundVariables(nc: NodeChange): Record<string, string> {
  let bindings = readNodeChangePluginData(nc, boundVariables) ?? {}
  // Each paint and effect carries its own aliases. An instance's copy pairs its component's plugin
  // data with paints or effects an override set, so the plugin data can name a binding they dropped.
  const decidedByPaints = (field: string) => {
    if (effectBindingTarget(field)) return nc.effects !== undefined
    const list = paintBindingTarget(field)?.list
    return list === 'fills'
      ? nc.fillPaints !== undefined
      : list === 'strokes' && nc.strokePaints !== undefined
  }
  bindings = Object.fromEntries(
    Object.entries(bindings).filter(([field]) => !decidedByPaints(field))
  )
  for (const entry of variableConsumptionEntries(nc)) {
    const binding =
      resolveVariableConsumptionEntry(entry) ??
      (nc.styleType === 'TEXT' ? resolveTextStyleConsumptionEntry(entry) : undefined)
    // A face binds by style or by weight, so the record's FONT_STYLE replaces the other one.
    if (binding)
      bindings = {
        ...omit(bindings, consumptionEntryFields(entry, nc.styleType === 'TEXT')),
        [binding.field]: binding.variableId
      }
    else if (entry.variableField && !referencesVariable(entry.variableData?.dataType))
      bindings = omit(bindings, consumptionEntryFields(entry, nc.styleType === 'TEXT'))
  }
  nc.fillPaints?.forEach((paint, i) => {
    const variableGuid = staticVariableData(paint.colorVar)?.value?.alias?.guid
    if (variableGuid) bindings[`fills/${i}/color`] = guidToString(variableGuid)
  })
  nc.strokePaints?.forEach((paint, i) => {
    const variableGuid = staticVariableData(paint.colorVar)?.value?.alias?.guid
    if (variableGuid) bindings[`strokes/${i}/color`] = guidToString(variableGuid)
  })
  if (nc.effects) Object.assign(bindings, effectBindingsFromKiwi(nc.effects))
  return bindings
}

export function extractPluginData(nc: NodeChange): PluginDataEntry[] {
  return (nc.pluginData ?? []).map((entry) => ({
    pluginId: entry.pluginID,
    key: entry.key,
    value: entry.value
  }))
}

export function extractLibrarySource(nc: NodeChange): SceneNode['librarySource'] {
  return readNodeChangePluginData(nc, librarySource) ?? null
}

export function extractLibraryLayerId(nc: NodeChange): SceneNode['libraryLayerId'] {
  return readNodeChangePluginData(nc, libraryLayer) ?? null
}

export function applyLibrarySourcePluginData(node: SceneNode): void {
  node.pluginData = withPluginData(node.pluginData, librarySource, node.librarySource ?? undefined)
  node.pluginData = withPluginData(node.pluginData, libraryLayer, node.libraryLayerId ?? undefined)
}

export function extractPluginRelaunchData(nc: NodeChange): PluginRelaunchDataEntry[] {
  return (nc.pluginRelaunchData ?? []).map((entry) => ({
    pluginId: entry.pluginID,
    command: entry.command,
    message: entry.message,
    isDeleted: entry.isDeleted
  }))
}

export function mergePluginData(pluginData: PluginDataEntry[]): PluginData[] {
  return pluginData.map((entry) => ({
    pluginID: entry.pluginId,
    key: entry.key,
    value: entry.value
  }))
}

export function serializePluginRelaunchData(
  entries: PluginRelaunchDataEntry[]
): PluginRelaunchData[] {
  return entries.map((entry) => ({
    pluginID: entry.pluginId,
    command: entry.command,
    message: entry.message,
    isDeleted: entry.isDeleted
  }))
}
