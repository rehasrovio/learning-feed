/**
 * Paths the API answers when it shares the app's origin: below `/api` on Vercel, or at the
 * root when the API is served there directly. The service worker must let a navigation to
 * any of them reach the server (sign-in above all), never answer it with the app shell.
 */
export const API_NAVIGATION_PATHS: readonly RegExp[] = [
  /^\/api(?:\/|$)/,
  /^\/auth\//,
  /^\/v1\//,
  /^\/health$/,
  /^\/ready$/,
  /^\/me$/,
];

/** True when a navigation to `pathname` is meant for the API, not the app. */
export function isApiNavigation(pathname: string): boolean {
  return API_NAVIGATION_PATHS.some((pattern) => pattern.test(pathname));
}
