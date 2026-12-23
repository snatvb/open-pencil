import { expect, test } from 'bun:test'

import { lint, ruleDiagnostics } from './helpers/lint.ts'

const rule = '@open-pencil/editor/no-direct-reparent'
const rules = { [rule]: 'error' }

test.each([
  ['packages/core/src/editor/structure/reorder.ts', 1],
  ['packages/core/src/figma-api/proxy.ts', 1],
  ['packages/core/src/tools/structure/arrange.ts', 1],
  ['packages/vue/src/shared/input/drop-target.ts', 1],
  ['packages/core/src/editor/history/restore.ts', 0],
  ['packages/core/src/io/formats/html/layers.ts', 0],
  ['packages/core/tests/editor/structure/reorder.test.ts', 0]
])('a direct reparentNode in %s is reported %i times', async (path, count) => {
  const diagnostics = await lint('graph.reparentNode(id, parentId)', rules, path)
  expect(ruleDiagnostics(diagnostics, rule)).toHaveLength(count)
})

test.each([
  'const { reparentNode } = graph',
  'const { reparentNode: move } = graph',
  "graph['reparentNode'](id, parentId)"
])('%s is reported in a command', async (source) => {
  const path = 'packages/core/src/editor/structure/reorder.ts'
  const diagnostics = await lint(source, rules, path)
  expect(ruleDiagnostics(diagnostics, rule)).toHaveLength(1)
})

test('moveLayers is accepted in a command', async () => {
  const path = 'packages/core/src/editor/structure/reorder.ts'
  const diagnostics = await lint('moveLayers(graph, [id], parentId)', rules, path)
  expect(ruleDiagnostics(diagnostics, rule)).toHaveLength(0)
})
