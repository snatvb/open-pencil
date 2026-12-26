import type { FigBlobTable } from '@open-pencil/fig/node-change'

export function citedInto(
  blobs: FigBlobTable,
  saved: readonly Uint8Array[]
): (index: number) => number {
  const blobIndex = new Map<number, number>()
  return (index) => {
    const known = blobIndex.get(index)
    if (known !== undefined) return known
    const added = blobs.add(saved[index] ?? new Uint8Array())
    blobIndex.set(index, added)
    return added
  }
}
