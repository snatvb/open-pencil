import type { DerivedSymbolOverride } from '#fig/instance-overrides/types'
import { nodeChangeToProps } from '#fig/node-change/convert'
import { pick } from 'es-toolkit/object'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import type { SceneNode } from '@open-pencil/scene-graph'

export type SavedTextData = NonNullable<DerivedSymbolOverride['derivedTextData']>

type SizedText = Pick<SceneNode, 'fontSize' | 'styleRuns'>

const DERIVED_TEXT_FIELDS = ['derivedTextGlyphs', 'derivedTextHeight', 'derivedLayout'] as const

export function firstCharacterSize(text: SizedText): number {
  const firstRun = text.styleRuns.find((run) => run.start === 0)
  return firstRun?.style.fontSize ?? text.fontSize
}

export function derivedTextOf(converted: Partial<SceneNode>): Partial<SceneNode> {
  return pick(converted, DERIVED_TEXT_FIELDS)
}

function shapedAtTextSize(
  node: SceneNode,
  glyphs: SceneNode['derivedTextGlyphs'] | undefined
): boolean {
  return glyphs?.[0]?.fontSize === firstCharacterSize(node)
}

export function savedLinesOf(
  node: SceneNode,
  data: SavedTextData,
  blobs: Uint8Array[]
): Partial<SceneNode> {
  const record = {
    type: 'TEXT',
    textAutoResize: node.textAutoResize,
    textData: { characters: node.text },
    derivedTextData: data
  } as NodeChange
  const { derivedTextGlyphs, ...lines } = derivedTextOf(
    nodeChangeToProps(record, blobs, 'occurrence')
  )
  return shapedAtTextSize(node, derivedTextGlyphs) ? { ...lines, derivedTextGlyphs } : lines
}
