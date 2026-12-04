import { testConfig } from '../test-support.js';

/**
 * Test-only stand-in for Google's OpenID Connect endpoints, so the full
 * sign-in flow runs without a real OAuth client or network.
 */

const ISSUER = 'https://accounts.google.com';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const ID_TOKEN_LIFETIME_SECONDS = 3600;

export interface FakeGoogleProfile {
  readonly email: string;
  readonly emailVerified: boolean;
}

export interface FakeGoogle {
  readonly fetch: typeof fetch;
  /** The profile the next token exchange answers with. */
  profile: FakeGoogleProfile;
  /** The nonce Auth.js sent in the authorisation request, echoed in the ID token. */
  nonce: string | undefined;
}

function base64Url(value: string): string {
  return Buffer.from(value).toString('base64url');
}

function idTokenFor(fake: FakeGoogle): string {
  const issuedAt = Math.floor(Date.now() / 1000);
  const claims = {
    iss: ISSUER,
    aud: testConfig.auth.googleClientId,
    sub: 'google-subject-1',
    email: fake.profile.email,
    email_verified: fake.profile.emailVerified,
    iat: issuedAt,
    exp: issuedAt + ID_TOKEN_LIFETIME_SECONDS,
    ...(fake.nonce === undefined ? {} : { nonce: fake.nonce }),
  };
  // The ID token arrives over the direct TLS token call, so its signature is
  // not verified by the client; a placeholder signature is enough here.
  return [
    base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })),
    base64Url(JSON.stringify(claims)),
    base64Url('signature'),
  ].join('.');
}

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

export function createFakeGoogle(profile: FakeGoogleProfile): FakeGoogle {
  const fake: FakeGoogle = {
    profile,
    nonce: undefined,
    fetch: (input) => {
      const url = urlOf(input);
      if (url === `${ISSUER}/.well-known/openid-configuration`) {
        return Promise.resolve(
          Response.json({
            issuer: ISSUER,
            authorization_endpoint: `${ISSUER}/o/oauth2/v2/auth`,
            token_endpoint: TOKEN_ENDPOINT,
            userinfo_endpoint: 'https://openidconnect.googleapis.com/v1/userinfo',
            jwks_uri: 'https://www.googleapis.com/oauth2/v3/certs',
            id_token_signing_alg_values_supported: ['RS256'],
          }),
        );
      }
      if (url === TOKEN_ENDPOINT) {
        return Promise.resolve(
          Response.json({
            access_token: 'fake-access-token',
            token_type: 'bearer',
            expires_in: ID_TOKEN_LIFETIME_SECONDS,
            scope: 'openid email profile',
            id_token: idTokenFor(fake),
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected request to ${url}`));
    },
  };
  return fake;
}
