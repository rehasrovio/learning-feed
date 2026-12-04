import { describe, expect, it } from 'vitest';
import { isPublicAddress, publicWebPolicy, refuseTarget } from './address-policy.js';

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '64:ff9b::a00:1',
    'not-an-ip',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['93.184.215.14', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111'])(
    'allows the public address %s',
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );
});

describe('refuseTarget with the public web policy', () => {
  it.each([
    'https://blog.example.com/feed.xml',
    'http://blog.example.com/',
    'https://blog.example.com:443/',
    'http://93.184.215.14/feed',
    'http://[2606:4700:4700::1111]/',
  ])('lets %s be tried', (url) => {
    expect(refuseTarget(new URL(url), publicWebPolicy)).toBeNull();
  });

  it.each([
    ['ftp://example.com/feed.xml', { kind: 'scheme' }],
    ['file:///etc/passwd', { kind: 'scheme' }],
    ['http://example.com:8080/', { kind: 'port', port: 8080 }],
    ['http://127.0.0.1/', { kind: 'address' }],
    ['http://[::1]/', { kind: 'address' }],
    ['http://169.254.169.254/latest/meta-data/', { kind: 'address' }],
    ['http://10.0.0.5/', { kind: 'address' }],
  ])('refuses %s', (url, refusal) => {
    expect(refuseTarget(new URL(url), publicWebPolicy)).toEqual(refusal);
  });
});
