import { describe, expect, test } from 'bun:test'

import { compareCodeUnits, firstFreeName, searchFold } from '#std/strings'

describe('compareCodeUnits', () => {
  test('orders by code unit, whatever the locale would say', () => {
    expect(['b', 'aa', 'Fills', 'fills', 'é', 'z'].sort(compareCodeUnits)).toEqual([
      'Fills',
      'aa',
      'b',
      'fills',
      'z',
      'é'
    ])
  })

  test('is zero only for equal strings', () => {
    expect(compareCodeUnits('a', 'a')).toBe(0)
    expect(compareCodeUnits('a', 'A')).toBe(1)
    expect(compareCodeUnits('', 'a')).toBe(-1)
  })
})

describe('searchFold', () => {
  test.each([
    ['İSTANBUL', 'istanbul'],
    ['Istanbul', 'istanbul'],
    ['IĞDIR', 'ığdır'],
    ['IŞIK', 'ışık'],
    ['Straße', 'straße']
  ])('%s matches %s', (text, query) => {
    expect(searchFold(text)).toBe(searchFold(query))
  })

  test('keeps combining dots above other letters', () => {
    expect(searchFold('A\u0307')).toBe('a\u0307')
    expect(searchFold('cat').includes(searchFold('a\u0307'))).toBe(false)
  })
})

test('firstFreeName skips the names taken, from the number it starts at', () => {
  const taken = new Set(['Icon2', 'Icon4'])
  const icon = (number: number) => `Icon${number}`
  expect([firstFreeName(taken, icon), firstFreeName(taken, icon, 4)]).toEqual(['Icon3', 'Icon5'])
})
