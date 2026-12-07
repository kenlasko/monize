import type { LineMark, LineMarks, MarkKind } from '@/lib/email-receipt-marks';

/**
 * An email's HTML with the profile editor's marks drawn into it, for the
 * editor's preview frame (`EmailPreviewFrame`). Pure apart from `DOMParser`.
 *
 * The server reads an HTML part as lines (`backend/src/email-receipts/imap/html-lines.util.ts`):
 * text in document order, invisible characters dropped, whitespace folded, a
 * line ended at every block element and table cell. This file finds each line
 * again in the parsed document's text, folded the same way, searching forward
 * from the previous line so a word that repeats ("Total") is found where the
 * line that read it is. It then wraps what a mark covers in `<mark>` elements
 * whose `data-mz-*` attributes name the fields (`markStyles` draws them).
 *
 * The document is parsed with `DOMParser`, which builds an inert document: no
 * script runs and nothing is fetched. The result is markup for a sandboxed
 * frame, never for this page's DOM.
 *
 * A line the search cannot place is reported in `missing` rather than guessed:
 * the lines of a profile that reads the email's TEXT part need not be in its
 * HTML at all. A `[image: alt]` line marks the image with that alt text and a
 * `<https://...>` line the link to that address.
 */

/**
 * The characters a parser drops before it reads a line (`INVISIBLE` in
 * `backend/src/email-receipts/parsing/receipt-lines.ts`, which
 * `email-html-marks.contract.test.ts` holds this to).
 */
export const INVISIBLE_CHARACTERS = /\u034F|[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/;

/** Elements whose text the server never reads as lines. */
const SKIPPED = new Set(['HEAD', 'TITLE', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);

/**
 * Elements that end a line on the server (`BLOCK_TAGS` in `html-lines.util.ts`):
 * text in two of them is apart even when no whitespace separates the tags, as
 * in minified mail. The fold puts a space between them, so a text-part line
 * that spans two cells ("Total $9.99") is found as the reader sees it.
 */
export const BLOCK_ELEMENTS: ReadonlySet<string> = new Set(
  [
    'p', 'div', 'br', 'tr', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'section', 'article', 'header',
    'footer', 'blockquote', 'hr', 'td', 'th', 'ul', 'ol', 'dl', 'dt', 'dd', 'thead', 'tbody', 'tfoot', 'caption',
    'main', 'nav', 'aside', 'figure', 'figcaption', 'form', 'address', 'center',
  ].map((tag) => tag.toUpperCase()),
);

/** The line-ending elements that never contain text. */
const VOID_BREAKS = new Set(['BR', 'HR']);

function blockOf(node: Node): Element | null {
  for (let at = node.parentElement; at !== null; at = at.parentElement) {
    if (BLOCK_ELEMENTS.has(at.tagName)) return at;
  }
  return null;
}

const IMAGE_LINE = /^\[image: (.*)\]$/;
const LINK_LINE = /^<(https?:\/\/.*)>$/;

/** The attribute each kind of mark writes; its value is the space-separated fields. */
export const MARK_ATTRIBUTES: Readonly<Record<MarkKind, string>> = {
  value: 'data-mz-value',
  line: 'data-mz-line',
  label: 'data-mz-label',
  item: 'data-mz-item',
  section: 'data-mz-section',
  guard: 'data-mz-guard',
};

interface Folded {
  /** The document's text, folded as a line is. */
  text: string;
  /** For each character of `text`, the text node and offset it came from; null for a space the fold put between two blocks. */
  nodes: Array<Text | null>;
  offsets: number[];
}

function isSkipped(node: Node): boolean {
  for (let at = node.parentElement; at !== null; at = at.parentElement) {
    if (SKIPPED.has(at.tagName)) return true;
  }
  return false;
}

/** The body's text in document order, invisible characters dropped and whitespace runs folded to one space. */
function foldDocument(doc: Document): Folded {
  const out: Folded = { text: '', nodes: [], offsets: [] };
  const parts: string[] = [];
  const walker = doc.createTreeWalker(doc.body ?? doc.documentElement, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let lastWasSpace = true;
  let lastBlock: Element | null | undefined;
  const separate = () => {
    if (lastWasSpace) return;
    parts.push(' ');
    out.nodes.push(null);
    out.offsets.push(0);
    lastWasSpace = true;
  };
  for (let current = walker.nextNode(); current !== null; current = walker.nextNode()) {
    // A void element that ends a line (`<br>`, `<hr>`) holds no text, so no text node has it as a block.
    if (current.nodeType === Node.ELEMENT_NODE) {
      if (VOID_BREAKS.has((current as Element).tagName)) separate();
      continue;
    }
    const node = current as Text;
    if (isSkipped(node)) continue;
    const block = blockOf(node);
    if (lastBlock !== undefined && block !== lastBlock) separate();
    lastBlock = block;
    const data = node.data;
    for (let i = 0; i < data.length; i++) {
      const ch = data[i];
      if (INVISIBLE_CHARACTERS.test(ch)) continue;
      const space = /\s/.test(ch);
      if (space && lastWasSpace) continue;
      parts.push(space ? ' ' : ch);
      out.nodes.push(node);
      out.offsets.push(i);
      lastWasSpace = space;
    }
  }
  out.text = parts.join('');
  return out;
}

/** What one line was found as: a range of the folded text, or an element (an image, a link). */
/**
 * What one line was found as: a range of the folded text, or the `index`-th
 * image or link of the document (an index, not the element, so a placement
 * holds for every parse of the same HTML).
 */
type Placement = { from: number; to: number } | { element: 'img' | 'a'; index: number };

const INVISIBLE_ALL = new RegExp(INVISIBLE_CHARACTERS.source, 'g');

/** A text as the server makes a line of it (`normalizeLine`, uncut): invisible characters dropped, whitespace folded, trimmed. */
export function foldLine(text: string): string {
  return text.replace(INVISIBLE_ALL, '').replace(/\s+/g, ' ').trim();
}

/**
 * The server cuts a long value to fit a line (a link's address inside its
 * brackets: `MAX_LINE_LENGTH - 2`, less a split surrogate): a line this long
 * may be the start of the attribute it came from.
 */
const CUT_AT_LEAST = 497;

/** Whether an attribute value, folded as a line, is what a line printed: equal, or a value the line was cut from. */
function sameValue(attribute: string | null, printed: string): boolean {
  const value = foldLine(attribute ?? '');
  return value === printed || (printed.length >= CUT_AT_LEAST && value.startsWith(printed));
}

/**
 * Where each line lies in the document, searching forward from where the
 * previous line was found; a line not found after it is looked for from the
 * start (the lines of a text part can come in another order), and is missing
 * when it is nowhere. Every line is placed, marked or not, so a repeated line
 * resolves to its own occurrence.
 */
function placeLines(doc: Document, folded: Folded, lines: readonly string[]): Map<number, Placement> {
  const placed = new Map<number, Placement>();
  const images = [...doc.querySelectorAll('img')];
  const links = [...doc.querySelectorAll('a[href]')];
  const used = { img: new Set<number>(), a: new Set<number>() };
  let cursor = 0;
  lines.forEach((line, index) => {
    if (line === '') return;
    const image = IMAGE_LINE.exec(line);
    const link = image ? null : LINK_LINE.exec(line);
    if (image || link) {
      const kind = image ? 'img' : 'a';
      const list = image ? images : links;
      const printed = image ? image[1] : link![1];
      const found = list.findIndex(
        (el, at) => !used[kind].has(at) && sameValue(el.getAttribute(image ? 'alt' : 'href'), printed),
      );
      if (found !== -1) {
        used[kind].add(found);
        placed.set(index + 1, { element: kind, index: found });
        return;
      }
      // A link line may also just be printed text: fall through to the text search.
    }
    let at = folded.text.indexOf(line, cursor);
    if (at !== -1) {
      cursor = at + line.length;
    } else {
      at = folded.text.indexOf(line);
    }
    if (at !== -1) placed.set(index + 1, { from: at, to: at + line.length });
  });
  return placed;
}

/**
 * The placements of the last email and lines placed. Typing changes the marks,
 * not the email: a new reading re-parses and re-wraps the email but does not
 * search it again for every line, which for a large email is the costly part.
 */
let lastPlacement: { html: string; lines: readonly string[]; placed: Map<number, Placement> } | null = null;

/** One character's marks, as the attributes its `<mark>` carries. */
type CharMarks = Map<string, Set<string>>;

function attributeKey(marks: CharMarks, tint: number | undefined): string {
  const keys = [...marks.entries()]
    .map(([attr, fields]) => `${attr}=${[...fields].sort().join(' ')}`)
    .sort();
  return `${keys.join('|')}#${tint ?? ''}`;
}

/**
 * Wrap each run of marked characters of one text node in one `<mark>`, in
 * place: the node is split at the run's edges (`splitText`) and the run's own
 * text node is moved into the mark. Nodes are only moved, never parsed, so no
 * text of the email can become markup. Runs are taken right to left, so the
 * offsets still to come stay valid in what is left of the node.
 */
function wrapNode(doc: Document, node: Text, marks: Map<number, { marks: CharMarks; tint?: number }>): void {
  const runs: Array<{ from: number; to: number; info: { marks: CharMarks; tint?: number } }> = [];
  const length = node.data.length;
  let from = 0;
  let key = '';
  for (let i = 0; i <= length; i++) {
    const info = i < length ? marks.get(i) : undefined;
    const next = i === length ? '\u0000end' : info === undefined ? '' : attributeKey(info.marks, info.tint);
    if (i === 0) {
      key = next;
      continue;
    }
    if (next !== key) {
      const runInfo = marks.get(from);
      if (key !== '' && runInfo !== undefined) runs.push({ from, to: i, info: runInfo });
      from = i;
      key = next;
    }
  }
  for (const run of runs.reverse()) {
    if (run.to < node.length) node.splitText(run.to);
    const piece = run.from > 0 ? node.splitText(run.from) : node;
    const mark = doc.createElement('mark');
    mark.setAttribute('data-mz', '');
    for (const [attr, fields] of run.info.marks) mark.setAttribute(attr, [...fields].sort().join(' '));
    if (run.info.tint !== undefined) mark.setAttribute('data-mz-tint', String(run.info.tint));
    piece.parentNode?.insertBefore(mark, piece);
    mark.appendChild(piece);
  }
}

function markElement(element: Element, marks: readonly LineMark[]): void {
  element.setAttribute('data-mz', '');
  for (const mark of marks) {
    const attr = MARK_ATTRIBUTES[mark.kind === 'value' ? 'line' : mark.kind];
    const current = element.getAttribute(attr);
    const fields = new Set((current ?? '').split(' ').filter(Boolean));
    fields.add(mark.field);
    element.setAttribute(attr, [...fields].sort().join(' '));
    // An item's fill is its tint, as on a wrapped run: without one no rule draws it.
    if (mark.tint !== undefined) element.setAttribute('data-mz-tint', String(mark.tint));
  }
}

export interface MarkedEmailHtml {
  /** The email's HTML did not stay clean through a re-parse: `html` is its lines as text instead. */
  unsafe?: boolean;
  /** The whole document, marks drawn in, serialized: give it to the frame's `srcDoc` behind its policy. */
  html: string;
  /** The marked lines (1-based) that could not be found in the HTML. */
  missing: number[];
}

/**
 * Draw `marks` (by 1-based line of `lines`, the lines the profile read) into
 * `html`. Line 0, the subject, is not in the body and is left to the caller.
 */
export function markEmailHtml(html: string, lines: readonly string[], marks: LineMarks): MarkedEmailHtml {
  const wanted = [...marks.keys()].filter((line) => line > 0 && line <= lines.length);
  const doc = cleanDocument(html);
  if (doc === null) return asPlainLines(lines, wanted);
  if (wanted.length === 0) return checked(serialize(doc), lines, wanted, []);

  const folded = foldDocument(doc);
  let placed: Map<number, Placement>;
  if (lastPlacement !== null && lastPlacement.html === html && lastPlacement.lines === lines) {
    placed = lastPlacement.placed;
  } else {
    placed = placeLines(doc, folded, lines);
    lastPlacement = { html, lines, placed };
  }
  const missing: number[] = [];
  const perNode = new Map<Text, Map<number, { marks: CharMarks; tint?: number }>>();

  const cover = (from: number, to: number, mark: LineMark) => {
    const attr = MARK_ATTRIBUTES[mark.kind];
    for (let k = from; k < to; k++) {
      const node = folded.nodes[k];
      // A space between two blocks is no character of the email: nothing to wrap.
      if (node === null) continue;
      // The whitespace a fold dropped between two characters of one node is covered too.
      const first = folded.offsets[k];
      const next = k + 1 < to && folded.nodes[k + 1] === node ? folded.offsets[k + 1] : first + 1;
      let byOffset = perNode.get(node);
      if (byOffset === undefined) {
        byOffset = new Map();
        perNode.set(node, byOffset);
      }
      for (let offset = first; offset < next; offset++) {
        let info = byOffset.get(offset);
        if (info === undefined) {
          info = { marks: new Map() };
          byOffset.set(offset, info);
        }
        let fields = info.marks.get(attr);
        if (fields === undefined) {
          fields = new Set();
          info.marks.set(attr, fields);
        }
        fields.add(mark.field);
        if (mark.tint !== undefined) info.tint = mark.tint;
      }
    }
  };

  for (const line of wanted.sort((a, b) => a - b)) {
    const where = placed.get(line);
    const lineMarks = marks.get(line) ?? [];
    if (where === undefined) {
      missing.push(line);
      continue;
    }
    if ('element' in where) {
      const element = doc.querySelectorAll(where.element === 'img' ? 'img' : 'a[href]')[where.index];
      if (element) markElement(element, lineMarks);
      continue;
    }
    for (const mark of lineMarks) {
      if (mark.kind === 'value' && mark.start !== undefined && mark.end !== undefined) {
        const start = Math.min(mark.start, where.to - where.from);
        const end = Math.min(mark.end, where.to - where.from);
        if (end > start) cover(where.from + start, where.from + end, mark);
      } else {
        cover(where.from, where.to, mark);
      }
    }
  }
  for (const [node, byOffset] of perNode) wrapNode(doc, node, byOffset);
  return checked(serialize(doc), lines, wanted, missing);
}

/**
 * Every `<meta http-equiv>` of the email is dropped, and every way it has to
 * name where a link opens. The preview frame is
 * same-origin (`EmailPreviewFrame`), so a `refresh` to one of this app's own
 * addresses would load it in the frame with the reader's cookies, which an
 * opaque-origin frame never sends. The frame's own policy meta comes before
 * the email (`buildEmailFrameDocument`) and is not the email's to remove.
 */
function dropPragmas(doc: Document): void {
  // First, every <template>: its contents are a separate fragment that no query
  // below reaches, and the frame's own parser turns a `shadowrootmode` template
  // into a live shadow root, which would bring back whatever it holds (a
  // refresh, a link with a target, an SVG link). The server never reads a
  // template's text (`SKIPPED`), so no line of the email is lost. Removed until
  // none is left, since a template can only be found once its parent's is gone.
  for (let found = doc.querySelectorAll('template'); found.length > 0; found = doc.querySelectorAll('template')) {
    for (const template of found) template.remove();
  }
  for (const meta of doc.querySelectorAll('meta[http-equiv]')) meta.remove();
  // A link's own target (`_self`) would navigate the frame itself to the
  // address, cookies included; without one, the frame's `<base target="_blank">`
  // applies and the sandbox, which allows no popups, opens nothing. The email's
  // own `<base>` goes too, so nothing of the email decides where a link points.
  for (const element of doc.querySelectorAll('a[target], area[target], form[target]')) element.removeAttribute('target');
  for (const base of doc.querySelectorAll('base')) base.remove();
  // An SVG (or MathML) link ignores the HTML `<base target>` and opens in its
  // own frame. Removing only its address is not enough: a `<set>` or
  // `<animate>` can write it back without any script. So no such link is left
  // at all (its contents stay, unwrapped), no animation may aim at an address,
  // and no other element of those namespaces keeps one.
  for (const link of doc.querySelectorAll('a')) {
    if (link.namespaceURI === XHTML) continue;
    // Moved node by node (never parsed): the link's contents take its place.
    while (link.firstChild) link.parentNode?.insertBefore(link.firstChild, link);
    link.remove();
  }
  for (const animation of doc.querySelectorAll([...ANIMATIONS].join(', '))) {
    const target = (animation.getAttribute('attributeName') ?? '').toLowerCase();
    if (animation.namespaceURI !== XHTML && (target === '' || target.endsWith('href'))) animation.remove();
  }
  for (const element of doc.querySelectorAll('[href]')) {
    if (element.namespaceURI !== XHTML) element.removeAttribute('href');
  }
  for (const element of doc.querySelectorAll('*')) {
    if (element.hasAttributeNS(XLINK, 'href')) element.removeAttributeNS(XLINK, 'href');
  }
}

const XHTML = 'http://www.w3.org/1999/xhtml';
/** SVG elements that can write an attribute, an address included, without any script. */
const ANIMATIONS: ReadonlySet<string> = new Set(['set', 'animate', 'animateMotion', 'animateTransform', 'discard']);
const XLINK = 'http://www.w3.org/1999/xlink';

/** How many times the email is cleaned and re-parsed before it is judged not to settle. */
const CLEAN_ROUNDS = 3;

const parse = (html: string): Document => new DOMParser().parseFromString(html, 'text/html');

/**
 * Anything left that could make the same-origin frame navigate or hide markup
 * from the cleanup: what `dropPragmas` removes. Zero for a clean document.
 */
function hasDanger(doc: Document): boolean {
  if (doc.querySelector('template, base, meta[http-equiv], a[target], area[target], form[target]')) return true;
  for (const element of doc.querySelectorAll('*')) {
    if (element.namespaceURI === XHTML) continue;
    if (element.localName === 'a' || element.hasAttribute('href') || element.hasAttributeNS(XLINK, 'href')) return true;
    if (ANIMATIONS.has(element.localName)) {
      const target = (element.getAttribute('attributeName') ?? '').toLowerCase();
      if (target === '' || target.endsWith('href')) return true;
    }
  }
  return false;
}

/**
 * The email cleaned, and cleaned again from its own serialization until a
 * parse of what the frame will be given finds nothing to remove: HTML does not
 * survive parse and serialize unchanged, and markup a first parse saw as text
 * (in foreign content, say) can be an element in the next. Null when it does
 * not settle within `CLEAN_ROUNDS`.
 */
function cleanDocument(html: string): Document | null {
  let doc = parse(html);
  for (let round = 0; round < CLEAN_ROUNDS; round++) {
    dropPragmas(doc);
    const reparsed = parse(serialize(doc));
    if (!hasDanger(reparsed)) return reparsed;
    doc = reparsed;
  }
  return null;
}

/**
 * The marked document, once more parsed as the frame will parse it: marks
 * moved text into new elements, so the round trip is checked again. An email
 * that does not hold still is shown as its lines, as text, and nothing marked.
 */
function checked(html: string, lines: readonly string[], wanted: number[], missing: number[]): MarkedEmailHtml {
  return hasDanger(parse(html)) ? asPlainLines(lines, wanted) : { html, missing };
}

/** The lines the profile read, as text in a document of their own: no markup of the email at all. */
function asPlainLines(lines: readonly string[], wanted: number[]): MarkedEmailHtml {
  // Built, not parsed: nothing of the parser it stands in for is trusted here.
  const doc = document.implementation.createHTMLDocument('');
  const pre = doc.createElement('pre');
  pre.textContent = lines.join('\n');
  doc.body.appendChild(pre);
  return { html: serialize(doc), missing: [...wanted].sort((a, b) => a - b), unsafe: true };
}

function serialize(doc: Document): string {
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

/** The id of the style element the frame's focus rules live in, so a focus change rewrites only that. */
export const FOCUS_STYLE_ID = 'monize-mark-focus';

/** The fill of a field's marks while it is not focused (a cool blue), and while it is (amber). */
const BASE_RULES = [
  'mark[data-mz]{background:transparent;color:inherit;padding:0}',
  '[data-mz-line]{background:rgba(59,130,246,.14)!important}',
  '[data-mz-item][data-mz-tint="0"]{background:rgba(16,185,129,.16)!important}',
  '[data-mz-item][data-mz-tint="1"]{background:rgba(16,185,129,.32)!important}',
  '[data-mz-label]{text-decoration:underline dotted rgba(59,130,246,.9)!important;text-decoration-thickness:2px!important}',
  '[data-mz-guard]{outline:1px dashed rgba(107,114,128,.9)!important}',
  '[data-mz-section]{outline:2px solid rgba(139,92,246,.75)!important;outline-offset:1px}',
  '[data-mz-value]{background:rgba(59,130,246,.38)!important;border-radius:2px}',
  'img[data-mz]{outline:3px solid rgba(59,130,246,.6)!important}',
].join('\n');

/** The base rules for every mark, for a `<style>` in the frame's head. */
export function markStyles(): string {
  return BASE_RULES;
}

/** A selector matching every mark of `field`, whatever its kind. */
export function focusSelector(field: string): string {
  return Object.values(MARK_ATTRIBUTES)
    .map((attr) => `[${attr}~="${cssString(field)}"]`)
    .join(',');
}

/** The rules that draw `field`'s marks strongly; empty when no field is focused. */
export function focusStyles(field: string | null): string {
  if (field === null) return '';
  const f = cssString(field);
  return [
    `[data-mz-line~="${f}"],[data-mz-item~="${f}"]{background:rgba(245,158,11,.28)!important}`,
    `[data-mz-label~="${f}"]{text-decoration-color:rgb(217,119,6)!important}`,
    `[data-mz-guard~="${f}"],[data-mz-section~="${f}"]{outline:2px solid rgb(217,119,6)!important}`,
    `[data-mz-value~="${f}"]{background:rgba(245,158,11,.75)!important;outline:2px solid rgb(217,119,6)!important}`,
    `img[data-mz-line~="${f}"]{outline:3px solid rgb(217,119,6)!important}`,
  ].join('\n');
}

/** A field name inside a quoted CSS attribute value: the names are identifiers, but nothing else gets through. */
function cssString(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '');
}
