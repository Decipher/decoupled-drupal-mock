import { describe, expect, it } from 'vitest'
import { isOwnNetwork } from '../src/own-network'
import { mayBeProduction } from '../src/production'

describe('a site that is not production', () => {
  it.each([
    // Loopback.
    '127.0.0.1:8931', '127.1.2.3', 'localhost', 'localhost:8080/drupal', '[::1]', '[::1]:8888',
    // The forms a URL turns into the ones above.
    '127.1', '2130706433', '[0:0:0:0:0:0:0:1]', 'LOCALHOST', 'localhost.',
    // Private ranges, at both ends of each.
    '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.1.20:8443', '[fc00::1]', '[fd12:3456::1]',
    // Development domains.
    'site.test', 'drupal.local', 'app.localhost:3000', 'client.ddev.site', 'a.b.ddev.site:8443',
    // A label that names an environment.
    'dev.example.org', 'stage.example.org', 'staging.example.org', 'STAGING.example.org', 'test.example.org', 'uat.example.org', 'preview.example.org',
    'www.staging.example.co.uk', 'staging.www.example.de', 'client.dev.agency.example', 'staging:8080',
  ])('%s', (host) => {
    expect(mayBeProduction(`https://${host}`)).toBe(false)
  })
})

describe('a site that may be production', () => {
  it.each([
    'www.example.org', 'example.org', 'example.org:8443/drupal', 'live.example.org',
    // Public addresses, next to the private ranges.
    '8.8.8.8', '11.0.0.1', '172.15.0.1', '172.32.0.1', '192.169.0.1', '128.0.0.1', '[2001:db8::1]', '[fe80::1]', '[::]',
    // A name that only looks like a private address.
    '10.example.org', '127.0.0.1.example.org', '192.168.example.org',
    // The registered domain says nothing of an environment.
    'test.com', 'www.example.dev', 'dev.to', 'www.preview.org',
    // Under the domain of a country, it can have three labels, and the host does not say whether it does.
    'www.preview.com.au', 'preview.com.au', 'test.co.uk', 'www.uat.tokyo.jp', 'staging.example.de', 'dev.example.xn--p1ai',
    // A label is matched whole.
    'latest.example.org', 'device.example.org', 'staging2.example.org', 'dev-client.example.org', 'global', 'ddev.site.example.org', 'attest',
    // The path and the query are not the host.
    'www.example.org/staging?env=dev',
  ])('%s', (host) => {
    expect(mayBeProduction(`https://${host}`)).toBe(true)
  })
})

describe('a host on the operator\'s own machine or network', () => {
  it.each(['127.0.0.1:8931', 'localhost', '[::1]:8888', '10.0.0.1', '192.168.1.20', '[fd12:3456::1]', 'site.test', 'drupal.local', 'client.ddev.site', 'drupal:8080', 'drupal_web'])('is %s', (host) => {
    expect(isOwnNetwork(`http://${host}`)).toBe(true)
  })

  // A copy may well be on the internet, and an address that only looks private is.
  it.each(['www.example.org', 'staging.example.org', '8.8.8.8', '172.32.0.1', '[2001:db8::1]', '127.0.0.1.example.org'])('is not %s', (host) => {
    expect(isOwnNetwork(`http://${host}`)).toBe(false)
  })
})
