import { describe, expect, test } from 'bun:test'
import { globSync, readFileSync } from 'node:fs'

import { READ_FIELDS } from '#fig/record-patch/read-fields'
import { READ_BINDINGS } from '#fig/record-patch/unread'
import ts from 'typescript'

import { parseSchema } from '@open-pencil/kiwi/schema-runtime'
import { repoPath } from '@open-pencil/test-support/paths'

const RECORD_CODE = [
  'packages/fig/src/**/*.ts',
  'packages/core/src/kiwi/**/*.ts',
  'packages/core/src/io/formats/fig/**/*.ts'
]
const ROOT = repoPath('.')

const COPIED_FIELDS = 'FIGMA_RAW_NODE_FIELD_KEYS'

const INTERACTIONS = [
  'packages/fig/src/node-change/interactions/read.ts',
  'packages/fig/src/node-change/interactions/write.ts'
]
const [READS_INTERACTIONS, WRITES_INTERACTIONS] = INTERACTIONS
const SLIDE_SCHEMA = 'packages/fig/src/node-change/slides/schema.ts'
const SLIDE_TRANSITION = 'packages/fig/src/node-change/slides/transition.ts'
const SLIDE_ACTIONS = ['packages/fig/src/node-change/slides/animations.ts', SLIDE_TRANSITION]

const EXPORT_SETTINGS = ['packages/fig/src/node-change/export/settings.ts']
const GRID_GAP_BINDINGS = [
  'packages/fig/src/instance-overrides/fields.ts',
  'packages/fig/src/instance-overrides/occurrence/swapped.ts',
  'packages/fig/src/node-change/variable/bindings.ts'
]

const NAMED_FOR_ANOTHER_USE: Readonly<Record<string, readonly string[]>> = {
  colorProfile: EXPORT_SETTINGS,
  connectionType: [...INTERACTIONS, ...SLIDE_ACTIONS],
  connectionURL: INTERACTIONS,
  easingType: [
    ...INTERACTIONS,
    'packages/fig/src/node-change/motion/presets/read.ts',
    'packages/fig/src/node-change/motion/read.ts',
    'packages/fig/src/node-change/motion/schema.ts',
    'packages/fig/src/node-change/slides/animations.ts',
    'packages/fig/src/node-change/slides/motion.ts',
    SLIDE_SCHEMA,
    SLIDE_TRANSITION,
    'packages/fig/src/node-change/variable/easing.ts'
  ],
  gridColumnGap: GRID_GAP_BINDINGS,
  gridRowGap: GRID_GAP_BINDINGS,
  handleMirroring: ['packages/fig/src/node-change/vector/network.ts'],
  interactionDuration: INTERACTIONS,
  interactionMaintained: [WRITES_INTERACTIONS],
  interactionType: [
    'packages/fig/src/node-change/interactions/merge.ts',
    ...INTERACTIONS,
    ...SLIDE_ACTIONS
  ],
  keyTrigger: INTERACTIONS,
  navigationType: [...INTERACTIONS, SLIDE_TRANSITION],
  overlayRelativePosition: INTERACTIONS,
  sortPosition: [
    'packages/core/src/io/formats/fig/export/variables.ts',
    'packages/fig/src/document/variables.ts',
    'packages/fig/src/node-change/motion/presets/write.ts'
  ],
  transitionDuration: [
    ...INTERACTIONS,
    'packages/fig/src/node-change/slides/animations.ts',
    SLIDE_SCHEMA,
    SLIDE_TRANSITION
  ],
  transitionNodeID: [
    READS_INTERACTIONS,
    'packages/fig/src/node-change/interactions/release.ts',
    WRITES_INTERACTIONS,
    ...SLIDE_ACTIONS
  ],
  transitionPreserveScroll: [READS_INTERACTIONS],
  transitionShouldSmartAnimate: INTERACTIONS,
  transformOrigin: ['packages/fig/src/node-change/motion/presets/write.ts'],
  transitionTimeout: [...INTERACTIONS, ...SLIDE_ACTIONS],
  transitionType: [...INTERACTIONS, SLIDE_TRANSITION],
  useAbsoluteBounds: EXPORT_SETTINGS
}

function namesIn(path: string): Set<string> {
  const names = new Set<string>()
  const visit = (node: ts.Node): void => {
    const isCopiedList =
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === COPIED_FIELDS
    if (isCopiedList) {
      return
    }
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) {
      names.add(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(path, readFileSync(repoPath(path), 'utf8'), ts.ScriptTarget.Latest))
  return names
}

const schema = parseSchema(readFileSync(repoPath('packages/kiwi/src/fig/schema/fig.kiwi'), 'utf8'))

const schemaNames = (definition: string): string[] =>
  schema.definitions.find(({ name }) => name === definition)?.fields.map(({ name }) => name) ?? []

const files = RECORD_CODE.flatMap((pattern) => globSync(pattern, { cwd: ROOT }))
  .map((path) => path.replaceAll('\\', '/'))
  .filter((path) => !/record-patch\/(read-fields|unread)\.ts$/.test(path))
  .toSorted()
const namesByFile = files.map((path) => [path, namesIn(path)] as const)

const filesNaming = (name: string): string[] =>
  namesByFile.flatMap(([path, names]) => (names.has(name) ? [path] : []))

describe('what a save takes from the archive as nobody reads it', () => {
  test('is no record field the reader or the writer names', () => {
    const named = schemaNames('NodeChange').filter((field) => filesNaming(field).length > 0)
    const read = named.filter((field) => !Object.hasOwn(NAMED_FOR_ANOTHER_USE, field))
    expect([...READ_FIELDS].toSorted()).toEqual(read.toSorted())
  })

  test('leaves out names only the known files use for something else', () => {
    const found = Object.keys(NAMED_FOR_ANOTHER_USE).map((field) => [field, filesNaming(field)])
    expect(Object.fromEntries(found)).toEqual(NAMED_FOR_ANOTHER_USE)
  })

  test('is no binding the reader or the writer names, but variants picked in a way they lack', () => {
    const named = schemaNames('VariableField').filter((field) => filesNaming(field).length > 0)
    expect(named.filter((field) => !READ_BINDINGS.has(field))).toEqual(['VARIANT_PROPERTIES'])
  })
})
