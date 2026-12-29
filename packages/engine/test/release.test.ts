import { describe, expect, it } from 'vitest'
import { omitsQuietly } from '../src/index'

describe('whether a Drupal release has the fix for SA-CORE-2026-020', () => {
  it.each(['10.6.24', '10.7.0', '11.4.15', '11.5.1', '11.6.0', '12.0.1', '12.1.0', '13.0.0'])('%s has it', (core) => {
    expect(omitsQuietly(core)).toBe(true)
  })

  it.each(['9.5.11', '10.5.30', '10.6.23', '11.3.20', '11.4.14', '11.5.0', '12.0.0'])('%s does not', (core) => {
    expect(omitsQuietly(core)).toBe(false)
  })
})
