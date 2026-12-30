import type { IdentityProvider } from '@learning-feed/shared';
import { createRemoteJWKSet, customFetch, errors, jwtVerify, type JWTPayload } from 'jose';

/** Who issued an ID token and where its signing keys are published. */
const ISSUERS: Readonly<Record<IdentityProvider, { issuer: string[]; keysUrl: string }>> = {
  // https://developers.google.com/identity/sign-in/ios/backend-auth
  google: {
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    keysUrl: 'https://www.googleapis.com/oauth2/v3/certs',
  },
  // https://developer.apple.com/documentation/signinwithapple/verifying-a-user
  apple: {
    issuer: ['https://appleid.apple.com'],
    keysUrl: 'https://appleid.apple.com/auth/keys',
  },
};

/** jose's errors that mean the token itself is bad, not that the keys could not be read. */
const BAD_TOKEN_ERRORS = [
  errors.JWTExpired,
  errors.JWTClaimValidationFailed,
  errors.JWTInvalid,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JWKSNoMatchingKey,
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
];

export interface IdentityTokenVerifier {
  /**
   * The verified email and subject in `idToken`, or `null` when the token is forged,
   * expired, meant for another app, or carries no email the provider has verified. Throws
   * when the provider's keys cannot be read.
   */
  verify(provider: IdentityProvider, idToken: string): Promise<VerifiedIdentity | null>;
}

export interface VerifiedIdentity {
  readonly email: string;
  readonly subject: string;
}

export interface IdentityTokenVerifierOptions {
  /** The app each provider's tokens must be issued for. */
  readonly audiences: Readonly<Record<IdentityProvider, string>>;
  readonly now: () => Date;
  /** Replaces the network for the providers' keys; only tests set it. */
  readonly fetch?: typeof fetch;
}

export function createIdentityTokenVerifier({
  audiences,
  now,
  fetch: fetchImpl,
}: IdentityTokenVerifierOptions): IdentityTokenVerifier {
  const keySet = (provider: IdentityProvider) =>
    // Keeps the keys in memory and reads them again only when a token names a new one.
    createRemoteJWKSet(
      new URL(ISSUERS[provider].keysUrl),
      fetchImpl === undefined ? {} : { [customFetch]: fetchImpl },
    );
  const keys = { google: keySet('google'), apple: keySet('apple') };

  return {
    verify: async (provider, idToken) => {
      let payload: JWTPayload;
      try {
        ({ payload } = await jwtVerify(idToken, keys[provider], {
          issuer: ISSUERS[provider].issuer,
          audience: audiences[provider],
          algorithms: ['RS256'],
          requiredClaims: ['sub', 'exp'],
          currentDate: now(),
        }));
      } catch (error) {
        if (BAD_TOKEN_ERRORS.some((type) => error instanceof type)) return null;
        throw error;
      }
      const { email, email_verified: emailVerified, sub } = payload;
      // Apple sends the flag as a string in some tokens.
      const isVerified = emailVerified === true || emailVerified === 'true';
      if (typeof email !== 'string' || !isVerified || sub === undefined) return null;
      return { email, subject: sub };
    },
  };
}
