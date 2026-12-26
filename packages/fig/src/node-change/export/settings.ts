import { readEffectiveFigmaRawField } from '#fig/source-metadata'
import { differenceWith, xorWith } from 'es-toolkit/array'
import { isEqual } from 'es-toolkit/predicate'
import * as v from 'valibot'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import type { ExportSetting, SceneNode } from '@open-pencil/scene-graph'
import { EXPORT_COLOR_PROFILE_NAMES } from '@open-pencil/scene-graph/color'
import {
  compactExportSetting,
  EXPORT_OPTION_DEFAULTS,
  type ExportFormatId
} from '@open-pencil/scene-graph/export-format'
import { clampExportScale } from '@open-pencil/scene-graph/export-scale'
import {
  hasPluginData,
  OPEN_PENCIL_PLUGIN_DATA,
  OPEN_PENCIL_PLUGIN_ID,
  readPluginData,
  withoutPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

import { readNodeChangePluginData } from '../plugin-data'

type SavedExports = Pick<NodeChange, 'type' | 'exportSettings' | 'pluginData'>

const { exportSettings, exportsFigmaLacks, layoutDirection } = OPEN_PENCIL_PLUGIN_DATA

const NATIVE_EXPORT_FORMATS: Record<string, ExportFormatId> = {
  PNG: 'png',
  JPEG: 'jpg',
  SVG: 'svg',
  PDF: 'pdf',
  LOTTIE: 'lottie',
  DOTLOTTIE: 'dotlottie'
}

const NATIVE_IMAGE_TYPES: ReadonlyMap<ExportFormatId, string> = new Map(
  Object.entries(NATIVE_EXPORT_FORMATS).map(([imageType, format]) => [format, imageType])
)

function mapNativeImageType(imageType: unknown): ExportFormatId | null {
  if (typeof imageType === 'string') return NATIVE_EXPORT_FORMATS[imageType] ?? null
  if (imageType === 0) return 'png'
  if (imageType === 1) return 'jpg'
  if (imageType === 2) return 'svg'
  if (imageType === 3) return 'pdf'
  if (imageType === 7) return 'lottie'
  if (imageType === 8) return 'dotlottie'
  return null
}

/** An enum Kiwi decodes by name, or by its index in `names` when it is a number. */
function nativeEnum<const T extends string>(names: readonly T[], value: unknown): T | undefined {
  const name = typeof value === 'number' ? names[value] : value
  return names.find((candidate) => candidate === name)
}

const CONSTRAINT_TYPES = ['CONTENT_SCALE', 'CONTENT_WIDTH', 'CONTENT_HEIGHT'] as const
const SVG_ID_MODES = ['IF_NEEDED', 'ALWAYS'] as const

const nativeExportSettingSchema = v.looseObject({
  imageType: v.unknown(),
  suffix: v.optional(v.string()),
  constraint: v.optional(
    v.looseObject({ type: v.unknown(), value: v.optional(v.pipe(v.number(), v.finite())) })
  ),
  contentsOnly: v.optional(v.boolean()),
  useAbsoluteBounds: v.optional(v.boolean()),
  colorProfile: v.optional(v.unknown()),
  svgOutlineText: v.optional(v.boolean()),
  svgIDMode: v.optional(v.unknown()),
  svgForceStrokeMasks: v.optional(v.boolean())
})

/** Figma's export options as the model keeps them; an option Figma left out reads as its default. */
function exportSettingFromNative(
  native: v.InferOutput<typeof nativeExportSettingSchema>,
  format: ExportFormatId
): ExportSetting {
  const constraint = nativeEnum(CONSTRAINT_TYPES, native.constraint?.type) ?? 'CONTENT_SCALE'
  const value = native.constraint?.value
  const svgIDMode = nativeEnum(SVG_ID_MODES, native.svgIDMode)
  const sized = constraint !== 'CONTENT_SCALE' && value !== undefined
  return compactExportSetting({
    // Clamp native CONTENT_SCALE too: malformed .fig data can carry huge multipliers.
    scale: constraint === 'CONTENT_SCALE' && value !== undefined ? clampExportScale(value) : 1,
    format,
    size: sized ? { type: constraint === 'CONTENT_WIDTH' ? 'WIDTH' : 'HEIGHT', value } : undefined,
    suffix: native.suffix,
    contentsOnly: native.contentsOnly,
    useAbsoluteBounds: native.useAbsoluteBounds,
    colorProfile: nativeEnum(EXPORT_COLOR_PROFILE_NAMES, native.colorProfile),
    svgOutlineText: native.svgOutlineText,
    svgIdAttribute: svgIDMode === undefined ? undefined : svgIDMode === 'ALWAYS',
    svgSimplifyStroke:
      native.svgForceStrokeMasks === undefined ? undefined : !native.svgForceStrokeMasks
  })
}

export function exportsListedByFigma(entries: NodeChange['exportSettings']): ExportSetting[] {
  return (entries ?? []).flatMap((entry): ExportSetting[] => {
    const native = v.safeParse(nativeExportSettingSchema, entry)
    if (!native.success) return []
    const format = mapNativeImageType(native.output.imageType)
    return format ? [exportSettingFromNative(native.output, format)] : []
  })
}

export function nativeExportSettings(settings: readonly ExportSetting[]) {
  return settings.flatMap(({ scale, format, size, ...options }) => {
    const imageType = NATIVE_IMAGE_TYPES.get(format)
    if (!imageType) {
      return []
    }
    const { svgOutlineText, svgIdAttribute, svgSimplifyStroke, ...shared } = {
      ...EXPORT_OPTION_DEFAULTS,
      ...options
    }
    const svg = {
      svgDataName: false,
      svgOutlineText,
      svgIDMode: svgIdAttribute ? 'ALWAYS' : 'IF_NEEDED',
      svgForceStrokeMasks: !svgSimplifyStroke
    }
    const constraint = size
      ? { type: `CONTENT_${size.type}`, value: size.value }
      : { type: 'CONTENT_SCALE', value: scale }
    return [{ ...shared, imageType, constraint, ...(format === 'svg' ? svg : {}) }]
  })
}

const exportsInPluginData = (record: SavedExports): ExportSetting[] | undefined =>
  readNodeChangePluginData(record, exportSettings)

function openPencilKeys({ pluginData = [] }: SavedExports): string[] {
  return pluginData.flatMap(({ pluginID, key }) =>
    pluginID === OPEN_PENCIL_PLUGIN_ID && key ? [key] : []
  )
}

/** Figma sorts a record's plugin data by key on every save; OpenPencil added its exports last. */
function mayBeSavedByFigmaSince(record: SavedExports): boolean {
  const keys = openPencilKeys(record)
  return isEqual(keys, keys.toSorted())
}

function isSavedByFigmaSince(record: SavedExports): boolean {
  const keys = openPencilKeys(record)
  return keys.indexOf(layoutDirection.key) > keys.indexOf(exportSettings.key)
}

/** Figma copies the plugin data of a component to its new instances, whose exports it leaves empty. */
function exportsFigmaLacksIn(record: SavedExports): ExportSetting[] {
  const saved = readNodeChangePluginData(record, exportsFigmaLacks)
  const isCopied = record.type === 'INSTANCE' && saved?.on !== 'INSTANCE'
  return saved && !isCopied ? saved.rows : []
}

function shownExports(record: SavedExports, kept: ExportSetting[] | undefined): ExportSetting[] {
  const known = exportsListedByFigma(nativeExportSettings(kept ?? []))
  const listed = !kept || mayBeSavedByFigmaSince(record) ? record.exportSettings : []
  const added = differenceWith(exportsListedByFigma(listed), known, isEqual)
  const shown = [...(kept ?? []), ...added]
  return [...shown, ...differenceWith(exportsFigmaLacksIn(record), shown, isEqual)]
}

export function extractExportSettings(record: SavedExports): ExportSetting[] {
  return shownExports(record, exportsInPluginData(record))
}

export function instanceExportSettings(
  instance: NodeChange,
  component: NodeChange | undefined
): ExportSetting[] {
  const kept = exportsInPluginData(instance)
  const isCopied =
    !!kept &&
    !!component &&
    isSavedByFigmaSince(instance) &&
    readNodeChangePluginData(instance, exportsFigmaLacks)?.on !== 'INSTANCE' &&
    [exportsInPluginData(component), extractExportSettings(component)].some(
      (own) => own && xorWith(own, kept, isEqual).length === 0
    )
  return shownExports(instance, isCopied ? undefined : kept)
}

export function serializeExportSettings(node: SceneNode, nc: NodeChange): void {
  const settings = node.exportSettings.map(compactExportSetting)
  const rows = settings.filter(({ format }) => !NATIVE_IMAGE_TYPES.has(format))
  const isListedAsSaved =
    !hasPluginData(node.pluginData, exportSettings) &&
    Array.isArray(readEffectiveFigmaRawField(node, 'exportSettings'))
  node.pluginData = withoutPluginData(node.pluginData, [exportSettings])
  if (rows.length > 0 || readPluginData(node.pluginData, exportsFigmaLacks)) {
    const apart = rows.length > 0 ? { on: node.type, rows } : undefined
    node.pluginData = withPluginData(node.pluginData, exportsFigmaLacks, apart)
  }
  if (isListedAsSaved) {
    return
  }
  if (settings.length > 0) {
    nc.exportSettings = nativeExportSettings(settings)
  } else {
    Reflect.deleteProperty(nc, 'exportSettings')
  }
}
