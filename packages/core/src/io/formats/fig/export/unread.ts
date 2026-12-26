import {
  completeWholeRecords,
  type FigArchiveRecordInfo,
  type FigRenumberedIds
} from '@open-pencil/fig'
import { shareMappedBlobIndices } from '@open-pencil/fig/node-change'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph } from '@open-pencil/scene-graph'
import type { GUID } from '@open-pencil/scene-graph/primitives'

import type { FigArchiveAccess } from '#core/kiwi/fig/session/archive/access'

import { citedInto } from './cited'
import { archiveRecords } from './patch/archived'
import { archiveRecordEdits } from './patch/edits'
import { propertyRenames } from './patch/property-renames'
import type { FigExportSetup, KiwiNodeChange } from './setup'

function changedIds(written: Iterable<readonly [string, GUID]>): Map<string, GUID> {
  return new Map([...written].filter(([id, guid]) => guidToString(guid) !== id))
}

function renumberedIds(setup: FigExportSetup, documentId: string | null): FigRenumberedIds {
  const layers = [...(setup.recordOwners ?? [])].flatMap(([id, layerId]) => {
    const guid = setup.nodeIdToGuid.get(layerId)
    return guid ? [[id, guid] as const] : []
  })
  const root = documentId ? [[documentId, setup.docGuid] as const] : []
  return {
    records: changedIds([...root, ...layers, ...setup.varIdToGuid]),
    properties: changedIds(setup.propertyIdToGuid),
    modes: changedIds(setup.modeIdToGuid)
  }
}

export async function withUnreadOfArchive(
  records: readonly KiwiNodeChange[],
  source: SceneGraph,
  setup: FigExportSetup,
  archive: FigArchiveAccess,
  info: FigArchiveRecordInfo
): Promise<KiwiNodeChange[]> {
  const byNode = archiveRecords(source)?.byNode ?? new Map<string, string>()
  const renames = propertyRenames({ ...setup, graph: source }, byNode)
  const edits = archiveRecordEdits(source, byNode, renames)
  const unread = await archive.unreadParts()
  const cite = citedInto(setup.blobs, unread.blobs)
  const renumbered = renumberedIds(setup, info.documentId)
  const written = new Set(records.flatMap(({ guid }) => (guid ? [guidToString(guid)] : [])))
  const isWritten = ({ guid }: NodeChange) => {
    const id = guid && guidToString(guid)
    const current = id && renumbered.records.get(id)
    return id !== undefined && written.has(current ? guidToString(current) : id)
  }
  return completeWholeRecords(
    records,
    {
      unread: unread.records.map((record) =>
        isWritten(record) ? shareMappedBlobIndices(record, cite) : record
      ),
      archiveIds: info.recordIds,
      renumbered
    },
    edits
  )
}
