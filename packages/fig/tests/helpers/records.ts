import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guid } from '@open-pencil/test-support/fig/guid'

/** A frame's record, placed under `parent` by its own number. */
export const record = (localID: number, parent: number | null, extra: Partial<NodeChange> = {}) =>
  ({
    guid: guid(localID),
    ...(parent === null ? {} : { parentIndex: { guid: guid(parent), position: `${localID}` } }),
    type: 'FRAME',
    ...extra
  }) as NodeChange
