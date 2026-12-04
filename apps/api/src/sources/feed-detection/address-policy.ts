import { BlockList, isIP } from 'node:net';

/**
 * Which network targets the API may fetch a pasted URL from. Pasting a URL makes the
 * server send a request, so without a policy it could be pointed at the hosting
 * provider's metadata service or anything else on a private network (server-side request
 * forgery). The default allows only public addresses on the standard web ports.
 */
export interface AddressPolicy {
  /** `address` is a resolved IPv4 or IPv6 address, never a host name. */
  readonly isAllowedAddress: (address: string) => boolean;
  /** `port` is the effective port: 80 or 443 when the URL leaves it out. */
  readonly isAllowedPort: (port: number) => boolean;
}

/**
 * Ranges that are not the public internet: "this network", private (RFC 1918), shared
 * carrier-grade NAT (RFC 6598), loopback, link-local (cloud metadata lives at
 * 169.254.169.254), IETF protocol assignments, documentation and benchmarking ranges,
 * multicast, reserved and broadcast. From the IANA IPv4 Special-Purpose Address Registry
 * (https://www.iana.org/assignments/iana-ipv4-special-registry).
 */
const NON_PUBLIC_IPV4_SUBNETS: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

/**
 * IPv6 equivalents, from the IANA IPv6 Special-Purpose Address Registry
 * (https://www.iana.org/assignments/iana-ipv6-special-registry): unspecified, loopback,
 * NAT64 (it can reach IPv4 private ranges, so it is refused whole), discard-only,
 * documentation, unique local, link-local and multicast. IPv4-mapped addresses
 * (`::ffff:10.0.0.1`) need no entry: `BlockList` checks them against the IPv4 ranges.
 */
const NON_PUBLIC_IPV6_SUBNETS: readonly (readonly [string, number])[] = [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
];

const IPV4 = 4;
const IPV6 = 6;

const nonPublic = new BlockList();
for (const [network, prefix] of NON_PUBLIC_IPV4_SUBNETS) {
  nonPublic.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of NON_PUBLIC_IPV6_SUBNETS) {
  nonPublic.addSubnet(network, prefix, 'ipv6');
}

/** True for an IP address on the public internet; false for anything else, or not an IP. */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === IPV4) return !nonPublic.check(address, 'ipv4');
  if (version === IPV6) return !nonPublic.check(address, 'ipv6');
  return false;
}

const HTTP_PORT = 80;
const HTTPS_PORT = 443;

/** Public addresses on ports 80 and 443 only, so internal services on other ports stay out of reach. */
export const publicWebPolicy: AddressPolicy = {
  isAllowedAddress: isPublicAddress,
  isAllowedPort: (port) => port === HTTP_PORT || port === HTTPS_PORT,
};
