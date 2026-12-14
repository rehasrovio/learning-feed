import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  OutputAssemblyError,
  assembleOutput,
  outputPathsFor,
  type OutputPaths,
} from './assemble.js';
import { apiFunctionConfig, batchFunctionConfig, outputConfig } from './output-config.js';

let workspace: string;
let paths: OutputPaths;

/** A workspace with what the builds leave behind: the web app, the API and the batch build. */
async function writeBuilds(): Promise<void> {
  await mkdir(path.join(paths.webDist, 'assets'), { recursive: true });
  await writeFile(path.join(paths.webDist, 'index.html'), '<!doctype html><title>LF</title>');
  await writeFile(path.join(paths.webDist, 'sw.js'), 'self.addEventListener("fetch", () => {});');
  await writeFile(path.join(paths.webDist, 'manifest.webmanifest'), '{}');
  await writeFile(path.join(paths.webDist, 'assets', 'index-abc123.js'), 'console.log(1);');
  await mkdir(paths.apiFunctionDist, { recursive: true });
  await writeFile(path.join(paths.apiFunctionDist, 'index.cjs'), 'module.exports = () => {};');
  await mkdir(paths.batchFunctionDist, { recursive: true });
  await writeFile(path.join(paths.batchFunctionDist, 'index.cjs'), 'module.exports = "batch";');
}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8')) as unknown;
}

beforeEach(async () => {
  workspace = await mkdtemp(path.join(tmpdir(), 'lf-vercel-output-'));
  paths = outputPathsFor(workspace);
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe('assembleOutput', () => {
  it('writes the web app as static files, the API as a function, and the routing', async () => {
    await writeBuilds();

    await assembleOutput(paths);

    const staticDir = path.join(paths.output, 'static');
    expect((await readdir(staticDir)).sort()).toEqual([
      'assets',
      'index.html',
      'manifest.webmanifest',
      'sw.js',
    ]);
    const functionDir = path.join(paths.output, 'functions', 'api.func');
    expect(await readFile(path.join(functionDir, 'index.cjs'), 'utf8')).toBe(
      'module.exports = () => {};',
    );
    expect(await readJson(path.join(functionDir, '.vc-config.json'))).toEqual(apiFunctionConfig());
    expect(await readJson(path.join(paths.output, 'config.json'))).toEqual(outputConfig());
  });

  it('writes the scheduled batch build as its own function with the schedule trigger', async () => {
    await writeBuilds();

    await assembleOutput(paths);

    const functionDir = path.join(paths.output, 'functions', '_vercel', 'build-batch.func');
    expect(await readFile(path.join(functionDir, 'index.cjs'), 'utf8')).toBe(
      'module.exports = "batch";',
    );
    expect(await readJson(path.join(functionDir, '.vc-config.json'))).toEqual(
      batchFunctionConfig(),
    );
  });

  it('refuses when the batch build function was not built', async () => {
    await writeBuilds();
    await rm(paths.batchFunctionDist, { recursive: true });

    await expect(assembleOutput(paths)).rejects.toThrow(/batch build function is missing/);
  });

  it('replaces an earlier output instead of mixing old files in', async () => {
    await writeBuilds();
    await mkdir(path.join(paths.output, 'static'), { recursive: true });
    await writeFile(path.join(paths.output, 'static', 'stale.js'), 'old');

    await assembleOutput(paths);

    expect(await readdir(path.join(paths.output, 'static'))).not.toContain('stale.js');
  });

  it('refuses when the web build is missing its service worker', async () => {
    await writeBuilds();
    await rm(path.join(paths.webDist, 'sw.js'));

    await expect(assembleOutput(paths)).rejects.toThrow(OutputAssemblyError);
  });

  it('refuses when the API function was not built', async () => {
    await writeBuilds();
    await rm(paths.apiFunctionDist, { recursive: true });

    await expect(assembleOutput(paths)).rejects.toThrow(/API function is missing/);
  });

  it('refuses a web build with an api folder, which would shadow the API', async () => {
    await writeBuilds();
    await mkdir(path.join(paths.webDist, 'api'));

    await expect(assembleOutput(paths)).rejects.toThrow(/shadow the API/);
  });
});
