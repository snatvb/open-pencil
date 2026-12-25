import type { NodeChange } from '@open-pencil/kiwi/fig/codec'

import { mapBlobIndices } from '../node-change/blobs'

/** Records kept apart from the archive, with the blobs they cite, which their indices number. */
export interface FigCitedRecords {
  records: NodeChange[]
  blobs: Uint8Array[]
}

/** Records with the archive blobs they cite, renumbered from 0 in the order they are cited. */
export function withCitedBlobs(
  records: readonly NodeChange[],
  archiveBlob: (index: number) => Uint8Array | undefined
): FigCitedRecords {
  const cited = new Map<number, number>()
  const blobs: Uint8Array[] = []
  const renumbered = records.map((record) =>
    mapBlobIndices(record, (index) => {
      const known = cited.get(index)
      if (known !== undefined) return known
      cited.set(index, blobs.length)
      blobs.push(archiveBlob(index) ?? new Uint8Array())
      return blobs.length - 1
    })
  )
  return { records: renumbered, blobs }
}
