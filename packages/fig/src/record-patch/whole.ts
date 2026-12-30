import { pickBy } from 'es-toolkit/object'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { ByteBuffer, type RuntimeCodec } from '@open-pencil/kiwi/schema-runtime'

import { readFigArchiveParts } from '../archive'
import { symbolDataOf, withSymbolOverrides } from '../instance-overrides/types'
import { VARIABLE_CONSUMPTION_MAPS } from '../node-change/variable/bindings'
import { withCitedBlobs, type FigCitedRecords } from './cited'
import {
  bindingsOf,
  entryOf,
  guidKey,
  withoutRepeats,
  withRenumberedIds,
  type FigRenumberedIds
} from './entry'
import { completeWrittenRecords, entriesById, type FigRecordPatch } from './merge'
import { archiveCodec, readRecordFields, scanMessage } from './scan'
import { isUnreadBinding, isUnreadField } from './unread'

const FIELDS_THAT_DECIDE: ReadonlySet<string> = new Set([
  'guid',
  'type',
  'locked',
  'targetAspectRatio',
  'exportSettings',
  'componentPropDefs',
  'variableSetModes',
  'symbolData',
  'guidPath',
  'overriddenSymbolID',
  ...VARIABLE_CONSUMPTION_MAPS
])

const isTaken = (field: string): boolean => FIELDS_THAT_DECIDE.has(field) || isUnreadField(field)

function takenFields<Fields extends Record<string, unknown>>(fields: Fields): Fields {
  const taken = pickBy(fields, (_, field) => isTaken(String(field)))
  const maps = VARIABLE_CONSUMPTION_MAPS.filter((map) => taken[map] !== undefined).map((map) => [
    map,
    { entries: bindingsOf(fields, map).filter(isUnreadBinding) }
  ])
  return { ...taken, ...Object.fromEntries(maps) } as Fields
}

export function unreadPart(record: NodeChange): NodeChange {
  const taken = takenFields(record)
  const overrides = symbolDataOf(record)?.symbolOverrides
  return overrides ? withSymbolOverrides(taken, overrides.map(takenFields)) : taken
}

const isBeyondIdentity = (record: NodeChange): boolean =>
  Object.keys(record).some((field) => field !== 'guid' && field !== 'type')

function blobBytes(codec: RuntimeCodec, encoded: Uint8Array | undefined): Uint8Array | undefined {
  if (!encoded) {
    return undefined
  }
  const { schema } = codec
  const blob = schema.decode(schema.definition('Blob'), new ByteBuffer(encoded))
  return blob.bytes as Uint8Array | undefined
}

export function figArchiveUnreadParts(bytes: ArrayBuffer): FigCitedRecords {
  const { schemaDeflated, dataRaw } = readFigArchiveParts(bytes)
  const codec = archiveCodec(schemaDeflated)
  const scanned = scanMessage(codec, dataRaw)
  const records = withoutRepeats(scanned.records)
    .map(({ value }) => unreadPart(readRecordFields(codec, value, isTaken)))
    .filter(isBeyondIdentity)
  return withCitedBlobs(records, (index) => blobBytes(codec, scanned.blobs.at(index)))
}

export function completeWholeRecords(
  records: readonly NodeChange[],
  archive: {
    unread: readonly NodeChange[]
    archiveIds: readonly string[]
    renumbered: FigRenumberedIds
  },
  changes: Pick<FigRecordPatch, 'propertyRenames' | 'swapped' | 'resets'>
): NodeChange[] {
  const written = entriesById(records)
  const { renumbered } = archive
  const archiveIds = archive.archiveIds.map((id) => guidKey(renumbered.records.get(id)) ?? id)
  const left = new Set(archiveIds.filter((id) => !written.has(id)))
  const archived = withRenumberedIds(archive.unread, renumbered).map(entryOf)
  completeWrittenRecords(
    archived,
    { ...changes, replaceVariables: false },
    left,
    written,
    (record) => record
  )
  return records.map((record) => written.get(guidKey(record.guid) ?? '')?.value ?? record)
}
