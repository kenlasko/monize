import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PDFJS_CMAPS_URL,
  PDFJS_STANDARD_FONTS_URL,
  PDFJS_WASM_URL,
  PDFJS_WORKER_URL,
} from './pdf-engine';

const FRONTEND = process.cwd();
const PDFJS = join(FRONTEND, 'node_modules', 'pdfjs-dist');

/**
 * pdf.js fetches its decoders and character maps by name while it draws, and
 * when one is missing it logs a warning and draws the page without it. So the
 * reader sees a blank page and nothing fails (issue #3466). This runs the real
 * copy script, in a directory of its own because `public/vendor` may be absent
 * or left over from an older version, and checks what the engine points at.
 */
describe('the pdf.js files the engine points at are vendored', () => {
  let project: string;
  const served = (url: string) => join(project, 'public', url);

  beforeAll(() => {
    project = mkdtempSync(join(tmpdir(), 'monize-copy-vendor-'));
    mkdirSync(join(project, 'scripts'));
    const script = join(project, 'scripts', 'copy-vendor.mjs');
    copyFileSync(join(FRONTEND, 'scripts', 'copy-vendor.mjs'), script);
    symlinkSync(join(FRONTEND, 'node_modules'), join(project, 'node_modules'));
    execFileSync(process.execPath, [script], { stdio: 'pipe' });
  });

  afterAll(() => {
    rmSync(project, { recursive: true, force: true });
  });

  it('has every decoder the installed worker asks for', () => {
    const worker = readFileSync(join(PDFJS, 'build', 'pdf.worker.mjs'), 'utf8');
    const decoders = Array.from(
      worker.matchAll(/["'`/}]([\w-]+\.wasm)["'`]/g),
      (match) => match[1],
    );
    // The scan has to keep finding them, or it would pass on an empty list.
    expect(decoders).toEqual(
      expect.arrayContaining(['jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm']),
    );
    const missing = decoders.filter(
      (file) => !existsSync(served(`${PDFJS_WASM_URL}${file}`)),
    );
    expect(missing).toEqual([]);
  });

  it('has the character maps, the fonts and the worker', () => {
    expect(readdirSync(served(PDFJS_CMAPS_URL)).sort()).toEqual(
      readdirSync(join(PDFJS, 'cmaps')).sort(),
    );
    expect(readdirSync(served(PDFJS_STANDARD_FONTS_URL)).sort()).toEqual(
      readdirSync(join(PDFJS, 'standard_fonts')).sort(),
    );
    expect(existsSync(served(PDFJS_WORKER_URL))).toBe(true);
  });

  it('adds no script beside the decoders', () => {
    const scripts = readdirSync(served(PDFJS_WASM_URL)).filter((file) =>
      /\.m?js$|quickjs/i.test(file),
    );
    expect(scripts).toEqual([]);
  });
});
