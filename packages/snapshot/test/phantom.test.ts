import { describe, expect, it } from 'vitest'
import { phantomReader } from '../src/phantom'

const UUID = '9af15b20-9480-459c-bce5-d00b5d41fa32'

describe('the configuration JSON:API refuses every user', () => {
  it('gives an entity as attributes, by the resource type the site lists it under', async () => {
    const asked: string[] = []
    const read = phantomReader((script) => {
      asked.push(script)
      return `{"uuid":"${UUID}","_core":{"default_config_hash":"x"},"id":"who_s_new","label":"Who's new","status":true}`
    })
    expect(await read('block--block', UUID)).toEqual({ drupal_internal__id: 'who_s_new', label: 'Who\'s new', status: true })
    expect(asked[0]).toContain(`getByTypeName('block--block')`)
    expect(asked[0]).toContain(UUID)
  })

  it('takes a type a module names, with hyphens or with no bundle', async () => {
    const asked: string[] = []
    const read = phantomReader((script) => { asked.push(script); return '{"id":"online"}' })
    expect(await read('store-type', UUID)).toEqual({ drupal_internal__id: 'online' })
    expect(await read('product-variation-type--product-variation-type', UUID)).toEqual({ drupal_internal__id: 'online' })
    expect(asked).toHaveLength(2)
  })

  it('gives nothing for what is not configuration', async () => {
    expect(await phantomReader(() => 'null')('node--page', UUID)).toBeUndefined()
  })

  it('asks the site for nothing when the type or the uuid is not one, as both reach PHP', async () => {
    const read = phantomReader(() => { throw new Error('asked') })
    expect(await read(`x'); print 1; ('`, UUID)).toBeUndefined()
    expect(await read('node--page', `x'); print 1; ('`)).toBeUndefined()
  })
})
