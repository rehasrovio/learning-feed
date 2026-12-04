/**
 * `@learning-feed/shared/network`: what the API and the jobs both need when they read
 * other sites. Node only (it uses `node:net`), so it has its own entry point and is never
 * pulled into the web app through the main one.
 */
export {
  ipLiteralHost,
  isPublicAddress,
  publicWebPolicy,
  refuseTarget,
  type AddressPolicy,
  type TargetRefusal,
} from './address-policy.js';
export {
  DEFAULT_TEXT_ENCODING,
  ENCODING_SNIFF_BYTES,
  charsetOf,
  decodeText,
} from './text-decoding.js';
