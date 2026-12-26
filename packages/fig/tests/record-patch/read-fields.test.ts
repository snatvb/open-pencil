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

const SLIDE_ACTIONS = [
  'packages/fig/src/node-change/slides/animations.ts',
  'packages/fig/src/node-change/slides/transition.ts'
]

const EXPORT_SETTINGS = ['packages/fig/src/node-change/export/settings.ts']
const GRID_GAP_BINDINGS = [
  'packages/fig/src/instance-overrides/fields.ts',
  'packages/fig/src/instance-overrides/occurrence/swapped.ts',
  'packages/fig/src/node-change/variable/bindings.ts'
]

const NAMED_FOR_ANOTHER_USE: Readonly<Record<string, readonly string[]>> = {
  colorProfile: EXPORT_SETTINGS,
  connectionType: SLIDE_ACTIONS,
  easingType: [
    'packages/fig/src/node-change/motion/presets/read.ts',
    'packages/fig/src/node-change/motion/read.ts',
    'packages/fig/src/node-change/motion/schema.ts',
    'packages/fig/src/node-change/slides/animations.ts',
    'packages/fig/src/node-change/slides/motion.ts',
    'packages/fig/src/node-change/slides/transition.ts',
    'packages/fig/src/node-change/variable/easing.ts'
  ],
  gridColumnGap: GRID_GAP_BINDINGS,
  gridRowGap: GRID_GAP_BINDINGS,
  handleMirroring: ['packages/fig/src/node-change/vector/network.ts'],
  interactionType: SLIDE_ACTIONS,
  navigationType: ['packages/fig/src/node-change/slides/transition.ts'],
  prototypeInteractions: [
    'packages/fig/src/document/bindings/references.ts',
    'packages/fig/src/node-change/slides/index.ts',
    'packages/fig/src/node-change/slides/motion.ts',
    'packages/fig/src/node-change/slides/transition.ts',
    'packages/fig/src/record-patch/reset.ts'
  ],
  sortPosition: [
    'packages/core/src/io/formats/fig/export/variables.ts',
    'packages/fig/src/document/variables.ts',
    'packages/fig/src/node-change/motion/presets/write.ts'
  ],
  transitionDuration: SLIDE_ACTIONS,
  transitionNodeID: SLIDE_ACTIONS,
  transformOrigin: ['packages/fig/src/node-change/motion/presets/write.ts'],
  transitionTimeout: SLIDE_ACTIONS,
  transitionType: ['packages/fig/src/node-change/slides/transition.ts'],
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
