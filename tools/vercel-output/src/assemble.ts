import { access, cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  API_FUNCTION_DIRECTORY,
  API_FUNCTION_HANDLER,
  API_PATH,
  BATCH_FUNCTION_HANDLER,
  BATCH_FUNCTION_PATH,
  apiFunctionConfig,
  batchFunctionConfig,
  outputConfig,
} from './output-config.js';

/** Where the builds put their results, and where the deployment goes. */
export interface OutputPaths {
  /** The web app's build (`apps/web/dist`). */
  readonly webDist: string;
  /** The bundled API function (`apps/api/dist/vercel`). */
  readonly apiFunctionDist: string;
  /** The bundled scheduled batch build (`apps/jobs/dist/vercel`). */
  readonly batchFunctionDist: string;
  /** Vercel's Build Output directory (`.vercel/output`). */
  readonly output: string;
}

export function outputPathsFor(workspaceRoot: string): OutputPaths {
  return {
    webDist: path.join(workspaceRoot, 'apps', 'web', 'dist'),
    apiFunctionDist: path.join(workspaceRoot, 'apps', 'api', 'dist', 'vercel'),
    batchFunctionDist: path.join(workspaceRoot, 'apps', 'jobs', 'dist', 'vercel'),
    output: path.join(workspaceRoot, '.vercel', 'output'),
  };
}

/** Files the web build must contain for the deployment to work offline and install. */
const REQUIRED_WEB_FILES = ['index.html', 'sw.js', 'manifest.webmanifest'] as const;

/** A build result is missing or would break routing; the deployment is not assembled. */
export class OutputAssemblyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OutputAssemblyError';
  }
}

async function requireFile(file: string, what: string): Promise<void> {
  try {
    await access(file);
  } catch {
    throw new OutputAssemblyError(`${what} is missing: ${file}. Did its build run?`);
  }
}

function toJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Writes `.vercel/output` from the builds, replacing any earlier one: `static/` (the web
 * app), `functions/api.func/` (the API), `functions/_vercel/build-batch.func/` (the
 * scheduled batch build), each with its `.vc-config.json`, and `config.json` (routing and
 * the schedule). Refuses a web build with an `api` entry at its root, which
 * would shadow the API.
 */
export async function assembleOutput(paths: OutputPaths): Promise<void> {
  for (const file of REQUIRED_WEB_FILES) {
    await requireFile(path.join(paths.webDist, file), `The web app's ${file}`);
  }
  await requireFile(path.join(paths.apiFunctionDist, API_FUNCTION_HANDLER), 'The API function');
  await requireFile(
    path.join(paths.batchFunctionDist, BATCH_FUNCTION_HANDLER),
    'The batch build function',
  );

  const webEntries = await readdir(paths.webDist);
  const apiSegment = API_PATH.slice(1);
  if (webEntries.includes(apiSegment)) {
    throw new OutputAssemblyError(
      `The web build has "${apiSegment}" at its root, which would shadow the API at ${API_PATH}.`,
    );
  }

  await rm(paths.output, { recursive: true, force: true });
  const staticDir = path.join(paths.output, 'static');
  const functionDir = path.join(paths.output, 'functions', API_FUNCTION_DIRECTORY);
  await mkdir(functionDir, { recursive: true });

  await cp(paths.webDist, staticDir, { recursive: true });
  await cp(
    path.join(paths.apiFunctionDist, API_FUNCTION_HANDLER),
    path.join(functionDir, API_FUNCTION_HANDLER),
  );
  await writeFile(path.join(functionDir, '.vc-config.json'), toJson(apiFunctionConfig()));

  const batchDir = path.join(paths.output, 'functions', `${BATCH_FUNCTION_PATH}.func`);
  await mkdir(batchDir, { recursive: true });
  await cp(
    path.join(paths.batchFunctionDist, BATCH_FUNCTION_HANDLER),
    path.join(batchDir, BATCH_FUNCTION_HANDLER),
  );
  await writeFile(path.join(batchDir, '.vc-config.json'), toJson(batchFunctionConfig()));
  await writeFile(path.join(paths.output, 'config.json'), toJson(outputConfig()));
}
