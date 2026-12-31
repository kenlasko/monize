import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { builtInReports } from '@/components/reports/report-definitions';
import { SUPPORTED_LOCALES } from '@/i18n/config';
import { UI_STYLES } from '@/lib/ui-styles';

/**
 * The marketing page is written by hand and nothing fails when the app moves on
 * without it. By the time somebody read it closely it claimed 46 reports of 48,
 * ten account types of eleven, three UI styles of four, no bank sync where there
 * was one, and install steps the server refused to start with. A visitor decides
 * from this page whether to trust the project with their finances, so what it
 * states about the source is checked against the source.
 */
const ROOT = join(__dirname, '..', '..', '..');
const SITE = join(ROOT, 'website');
const read = (...path: string[]): string => readFileSync(join(ROOT, ...path), 'utf8');

const html = read('website', 'index.html');
/** The words a reader sees, with tags and line breaks flattened. */
const text = html
  .slice(html.indexOf('<body'))
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ');

const WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen',
];
const inWords = (count: number): string => WORDS[count] ?? String(count);

/** A PNG's own width and height, from its header. */
function pngSize(file: string): string {
  const head = readFileSync(file).subarray(16, 24);
  return `${head.readUInt32BE(0)}x${head.readUInt32BE(4)}`;
}

/** The body of the page section with this id. */
function section(id: string): string {
  const from = html.indexOf(`id="${id}"`);
  expect(from, `#${id} is gone from index.html -- update this guard with it`).toBeGreaterThan(-1);
  return html.slice(from, html.indexOf('</section>', from));
}

describe('the marketing page says what the source says', () => {
  it('counts the built-in reports', () => {
    expect(html).toContain(`<span id="repCount">${builtInReports.length}</span> reports`);
    const others = Array.from(text.matchAll(/\b(\d+) (?:built-in )?reports\b/g), ([, count]) => Number(count));
    expect(others.filter((count) => count !== builtInReports.length)).toEqual([]);
  });

  it('counts the account types', () => {
    const source = read('backend', 'src', 'accounts', 'entities', 'account.entity.ts');
    const members = source.match(/export enum AccountType \{([^}]*)\}/)?.[1].match(/^\s*[A-Z_]+ =/gm) ?? [];
    expect(members.length).toBeGreaterThan(0);
    expect(text.toLowerCase()).toContain(`${inWords(members.length)} types, from chequing`);
  });

  it('counts the UI styles and shows each of them', () => {
    const looks = section('styles');
    expect(looks.toLowerCase()).toContain(`<h2>${inWords(UI_STYLES.length)} looks`);
    expect(looks.match(/<figure/g)).toHaveLength(UI_STYLES.length);
  });

  it('counts the languages, without the pseudo-locale', () => {
    const shipped = SUPPORTED_LOCALES.filter((locale) => !locale.devOnly);
    expect(text).toContain(`${shipped.length} languages and regional versions`);
  });

  it('names each report the way the app does', () => {
    const names = JSON.parse(read('frontend', 'src', 'i18n', 'messages', 'en', 'reports.json')).page.names;
    const known = new Set(builtInReports.map(({ id }) => names[id]));
    const shown = Array.from(section('repGrid').matchAll(/<figcaption><b>([^<]+)<\/b>/g), ([, name]) =>
      name.replace(/&amp;/g, '&'),
    );
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.filter((name) => !known.has(name))).toEqual([]);
  });

  it('gives install steps the server starts with', () => {
    const steps = section('selfhost');
    const compose = read('docker-compose.prod.yml');
    // `${NAME:?message}` is a variable Compose refuses to start without.
    const demanded = Array.from(compose.matchAll(/\$\{([A-Z_]+):\?/g), ([, name]) => name);
    const required = new Set(['POSTGRES_PASSWORD', 'JWT_SECRET', 'ENCRYPTION_KEY', ...demanded]);
    expect(Array.from(required).filter((name) => !new RegExp(`${name}=`).test(steps))).toEqual([]);

    const port = read('.env.example').match(/^FRONTEND_PORT=(\d+)/m)?.[1];
    expect(steps).toContain(`http://localhost:${port}`);
    for (const [, file] of steps.matchAll(/docker compose -f (\S+)/g)) expect(existsSync(join(ROOT, file)), file).toBe(true);
  });

  /**
   * zsh, the default shell on a Mac, does not treat `#` as a comment when a line
   * is pasted: `openssl rand -hex 32  # for ENCRYPTION_KEY` hands openssl four
   * extra arguments and prints no key. And a hint copied into .env is a value.
   */
  it('gives commands that can be pasted as they are', () => {
    const blocks = Array.from(html.matchAll(/<pre[^>]*aria-label="([^"]*)"[^>]*><code>([\s\S]*?)<\/code>/g));
    expect(blocks.length).toBeGreaterThan(0);

    const commands = blocks.filter(([, label]) => /command/i.test(label));
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.filter(([, , code]) => /#/.test(code)).map(([, label]) => label)).toEqual([]);

    const settings = blocks.filter(([, label]) => /settings/i.test(label)).map(([, , code]) => code);
    expect(settings.length).toBeGreaterThan(0);
    expect(settings.join('\n').match(/=<span class="c">/g)).toBeNull();
  });

  /**
   * The functions listed at the top of the page open the tour at their own
   * screen, matched by name. A renamed screen would leave the link scrolling to
   * whichever screen happens to be showing.
   */
  it('links each function at the top to a screen the tour has', () => {
    const screens = Array.from(html.matchAll(/class="screen" data-name="([^"]*)"/g), ([, name]) => name);
    const linked = Array.from(html.matchAll(/<a href="#tour" data-tour="([^"]*)"/g), ([, name]) => name);

    expect(linked.length).toBeGreaterThan(0);
    expect(linked.filter((name) => !screens.includes(name))).toEqual([]);
  });

  /**
   * The breadth of the program is what the page sells. The first screen names
   * the areas it covers, and the one loud section has to show each of them.
   */
  it('covers each area the first screen promises', () => {
    const promised = html.match(/<p class="lede">([^.]*?) in one program/)?.[1].toLowerCase().split(/, | and /) ?? [];
    expect(promised.length).toBeGreaterThan(0);

    const cover = section('features').match(/<dl class="cover">([\s\S]*?)<\/dl>/)?.[1] ?? '';
    const areas = Array.from(cover.matchAll(/<dt><a href="\/docs\/[^"]+">([^<]+)<\/a><\/dt>/g), ([, name]) => name.toLowerCase());
    expect(promised.filter((area) => !areas.some((name) => name.includes(area)))).toEqual([]);
  });

  it('says that AI wrote it and that it has no warranty', () => {
    const made = section('made');
    expect(made).toContain('100% written by AI');
    expect(read('README.md')).toContain('100% written by AI');
    expect(made).toMatch(/<a href="[^"]*\/LICENSE"[^>]*>no warranty<\/a>/);
    expect(read('LICENSE')).toContain('THERE IS NO WARRANTY FOR THE PROGRAM');
  });

  /** The page says nothing is released before these pass, so a release has to wait for them. */
  it('holds a release back for the checks it names', () => {
    const job = read('.github', 'workflows', 'ci.yml').split(/^  prepare-release:$/m)[1] ?? '';
    const needs = job.match(/^    needs:\s*\[([^\]]*)\]/m)?.[1].split(',').map((name) => name.trim()) ?? [];
    const named = ['backend-unit-tests', 'backend-integration-tests', 'frontend-unit-tests', 'e2e-tests', 'npm-audit', 'bearer-scan'];
    expect(named.filter((name) => !needs.includes(name))).toEqual([]);
  });

  it('shows pictures that exist, at their real size, in both themes', () => {
    const images = Array.from(html.matchAll(/<img src="(docs\/images\/[^"]+)" width="(\d+)" height="(\d+)" alt="([^"]*)"/g));
    // Every guide picture on the page is written in the one form this reads.
    expect(images).toHaveLength((html.match(/<img[^>]*docs\/images\//g) ?? []).length);

    const problems = images.flatMap(([, src, width, height, alt]) => {
      const file = join(SITE, src);
      const light = src.replace(/\.png$/, '.light.png');
      if (!existsSync(file)) return [`${src} does not exist`];
      return [
        ...(pngSize(file) === `${width}x${height}` ? [] : [`${src} is ${pngSize(file)}, not ${width}x${height}`]),
        ...(alt.trim() ? [] : [`${src} has no alt text`]),
        ...(existsSync(join(SITE, light)) && !html.includes(`srcset="${light}"`) ? [`${src} never shows ${light}`] : []),
        ...(html.includes(`srcset="${light}"`) && pngSize(join(SITE, light)) !== pngSize(file)
          ? [`${light} is not the size of ${src}`]
          : []),
      ];
    });
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('links to guide pages and sections that exist', () => {
    const links = new Set(Array.from(html.matchAll(/href="(\/docs\/[^"]*|#[^"]*)"/g), ([, href]) => href));
    expect(links.size).toBeGreaterThan(0);

    const broken = Array.from(links).filter((href) => {
      if (href.startsWith('#')) return !html.includes(`id="${href.slice(1)}"`);
      const [page, anchor] = href.slice('/docs/'.length).split('#');
      const file = join(SITE, 'docs', `${page || 'index'}.html`);
      return !existsSync(file) || (anchor !== undefined && !readFileSync(file, 'utf8').includes(`id="${anchor}"`));
    });
    expect(broken).toEqual([]);
  });
});
