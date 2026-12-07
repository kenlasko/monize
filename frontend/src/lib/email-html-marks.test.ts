import { describe, it, expect, vi, afterEach } from 'vitest';
import { focusSelector, focusStyles, markEmailHtml } from './email-html-marks';
import type { LineMark } from './email-receipt-marks';

const marksOf = (entries: Array<[number, LineMark[]]>) => new Map(entries);

/** The marked document, parsed back, for querying. */
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('markEmailHtml', () => {
  it('wraps a value inside a table cell, and the rest of its line as the line', () => {
    const html = '<table><tr><td>Total</td><td>$12.34</td></tr></table>';
    // The server reads this as two lines: "Total" and "$12.34".
    const { html: out, missing } = markEmailHtml(html, ['Total', '$12.34'], marksOf([
      [2, [{ kind: 'line', field: 'total' }, { kind: 'value', field: 'total', start: 1, end: 6 }]],
    ]));
    expect(missing).toEqual([]);
    const doc = parse(out);
    const value = doc.querySelector('[data-mz-value~="total"]');
    expect(value?.textContent).toBe('12.34');
    expect(value?.getAttribute('data-mz-line')).toBe('total');
    expect([...doc.querySelectorAll('[data-mz-line~="total"]')].map((el) => el.textContent).join('')).toBe('$12.34');
  });

  it('finds a text-part line that spans two cells of minified HTML, wrapping only the email’s characters', () => {
    const html = '<table><tr><td>Total</td><td>$9.99</td></tr></table>';
    const { html: out, missing } = markEmailHtml(html, ['Total $9.99'], marksOf([
      [1, [{ kind: 'line', field: 'total' }, { kind: 'value', field: 'total', start: 6, end: 11 }]],
    ]));
    expect(missing).toEqual([]);
    const doc = parse(out);
    expect(doc.querySelector('[data-mz-value]')?.textContent).toBe('$9.99');
    expect([...doc.querySelectorAll('td')].map((td) => td.textContent)).toEqual(['Total', '$9.99']);
  });

  it('finds a line written over inline elements, entities, NBSP and zero-width characters', () => {
    const html = '<p><b>Order</b>&nbsp;#​<span>A-1</span></p>';
    const { html: out, missing } = markEmailHtml(html, ['Order #A-1'], marksOf([
      [1, [{ kind: 'value', field: 'orderId', start: 7, end: 10 }]],
    ]));
    expect(missing).toEqual([]);
    expect(parse(out).querySelector('[data-mz-value]')?.textContent).toBe('A-1');
  });

  it('resolves a repeated word to the line that read it, searching forward', () => {
    const html = '<p>Total items</p><p>Subtotal 5</p><p>Total</p><p>9.00</p>';
    const lines = ['Total items', 'Subtotal 5', 'Total', '9.00'];
    const { html: out } = markEmailHtml(html, lines, marksOf([[3, [{ kind: 'label', field: 'total' }]]]));
    const labelled = parse(out).querySelector('[data-mz-label]');
    // Not the "Total" of line 1, nor the one inside "Subtotal".
    expect(labelled?.parentElement?.textContent).toBe('Total');
  });

  it('marks an image line on the image and a link line on the link', () => {
    const html = '<p>Hi</p><img alt="Logo" src="data:,"><a href="https://shop.example/o/1">View</a>';
    const lines = ['Hi', '[image: Logo]', 'View', '<https://shop.example/o/1>'];
    const { html: out, missing } = markEmailHtml(html, lines, marksOf([
      [2, [{ kind: 'line', field: 'payee' }]],
      [4, [{ kind: 'line', field: 'orderId' }]],
    ]));
    expect(missing).toEqual([]);
    const doc = parse(out);
    expect(doc.querySelector('img')?.getAttribute('data-mz-line')).toBe('payee');
    expect(doc.querySelector('a')?.getAttribute('data-mz-line')).toBe('orderId');
  });

  it('finds a link line the server cut, and an image whose alt holds invisible characters', () => {
    const long = `https://shop.example/track?${'x'.repeat(700)}`;
    // The server prints the address cut to fit the line: MAX_LINE_LENGTH - 2 inside the brackets.
    const printed = `<${long.slice(0, 498)}>`;
    const html = `<a href="${long}">Track</a><img alt="Lo\u200bgo  mark" src="data:,">`;
    const { html: out, missing } = markEmailHtml(html, ['Track', printed, '[image: Logo mark]'], marksOf([
      [2, [{ kind: 'line', field: 'linkKey' }]],
      [3, [{ kind: 'line', field: 'payee' }]],
    ]));
    expect(missing).toEqual([]);
    const doc = parse(out);
    expect(doc.querySelector('a')?.getAttribute('data-mz-line')).toBe('linkKey');
    expect(doc.querySelector('img')?.getAttribute('data-mz-line')).toBe('payee');
  });

  it('places the same email the same way when only the marks change', () => {
    const html = '<p>Total 1</p><p>Pen 2</p>';
    const lines = ['Total 1', 'Pen 2'];
    const first = markEmailHtml(html, lines, marksOf([[1, [{ kind: 'line', field: 'total' }]]]));
    const second = markEmailHtml(html, lines, marksOf([[2, [{ kind: 'item', field: 'items', tint: 0 }]]]));
    expect(parse(first.html).querySelector('[data-mz-line]')?.textContent).toBe('Total 1');
    expect(parse(second.html).querySelector('[data-mz-item]')?.textContent).toBe('Pen 2');
    expect(parse(second.html).querySelector('[data-mz-line]')).toBeNull();
  });

  it('reports a line the HTML does not hold instead of guessing', () => {
    const { missing } = markEmailHtml('<p>Hello</p>', ['Hello', 'Only in the text part'], marksOf([
      [2, [{ kind: 'line', field: 'total' }]],
    ]));
    expect(missing).toEqual([2]);
  });

  it('skips what the server skips: a style or title text is never matched', () => {
    const html = '<html><head><title>Total</title><style>.Total{}</style></head><body><p>Total</p></body></html>';
    const { html: out } = markEmailHtml(html, ['Total'], marksOf([[1, [{ kind: 'line', field: 'total' }]]]));
    const doc = parse(out);
    expect(doc.querySelector('title')?.textContent).toBe('Total');
    expect(doc.querySelector('p [data-mz-line]')?.textContent).toBe('Total');
  });

  it('keeps hostile markup inert: nothing runs while marking, and the scripts stay data for the sandboxed frame', () => {
    let ran = false;
    (globalThis as unknown as { __mzRan: () => void }).__mzRan = () => {
      ran = true;
    };
    const html = '<p>Total 1</p><script>__mzRan()</script><img src="x" onerror="__mzRan()"><meta http-equiv="refresh" content="0;url=https://evil.example">';
    const { html: out } = markEmailHtml(html, ['Total 1'], marksOf([[1, [{ kind: 'line', field: 'total' }]]]));
    expect(ran).toBe(false);
    expect(out).toContain('data-mz-line="total"');
  });

  it('drops every pragma of the email: a refresh must not navigate a same-origin frame, marked or not', () => {
    const html =
      '<head><meta http-equiv="refresh" content="0;url=/api/v1/auth/logout"><META HTTP-EQUIV="Refresh" content="1"></head><body><p>Total 1</p></body>';
    for (const marks of [new Map(), marksOf([[1, [{ kind: 'line', field: 'total' }]]])]) {
      const { html: out } = markEmailHtml(html, ['Total 1'], marks);
      expect(out.toLowerCase()).not.toContain('http-equiv');
      expect(out).not.toContain('/api/v1/auth/logout');
    }
  });

  it('drops every link target and the email’s own base, so a click cannot navigate the same-origin frame', () => {
    const html =
      '<base href="https://evil.example/" target="_self"><a href="/app/path" target="_self">a</a><a href="/x" target="_top">b</a><map><area href="/y" target="_self"></map><form target="_self"></form>';
    const { html: out } = markEmailHtml(html, [], new Map());
    const doc = parse(out);
    expect(doc.querySelector('[target]')).toBeNull();
    expect(doc.querySelector('base')).toBeNull();
    expect(doc.querySelectorAll('a')).toHaveLength(2);
  });

  it('takes the address off every SVG link, which would open in the frame whatever the base says', () => {
    const html =
      '<p><a href="/ok">html</a></p><svg><a href="/settings/security"><text>View</text></a><a xlink:href="/x" xmlns:xlink="http://www.w3.org/1999/xlink"><text>Old</text></a></svg>';
    const { html: out } = markEmailHtml(html, [], new Map());
    const doc = parse(out);
    expect(doc.querySelectorAll('svg a')).toHaveLength(0);
    expect([...doc.querySelectorAll('svg text')].map((t) => t.textContent)).toEqual(['View', 'Old']);
    expect(out).not.toContain('/settings/security');
    expect(out).not.toContain('"/x"');
    // An HTML link keeps its address: the frame's base target and the sandbox stop it.
    expect(doc.querySelector('p a')?.getAttribute('href')).toBe('/ok');
  });

  it('leaves no SVG link for an animation to give an address back to', () => {
    const html =
      '<svg><a><set attributeName="href" to="/settings/security"/><animate attributeName="xlink:href" values="/x"/><text>View</text></a><circle><animate attributeName="r" values="1;2"/></circle></svg><math><mi href="/m">x</mi></math>';
    const { html: out } = markEmailHtml(html, [], new Map());
    const doc = parse(out);
    expect(doc.querySelector('svg a')).toBeNull();
    expect(doc.querySelector('svg text')?.textContent).toBe('View');
    expect(doc.querySelector('set')).toBeNull();
    expect(out).not.toContain('/settings/security');
    expect(out).not.toContain('"/x"');
    expect(doc.querySelector('mi')?.hasAttribute('href')).toBe(false);
    // An animation of anything but an address stays.
    expect(doc.querySelector('circle animate')?.getAttribute('attributeName')).toBe('r');
  });

  it('removes every template, so a declarative shadow root cannot bring back what was stripped', () => {
    const html =
      '<p>Total 1</p><div><template shadowrootmode="open"><meta http-equiv="refresh" content="0;url=/api/v1/x"><a href="/app" target="_self">go</a><svg><a href="/svg"><text>s</text></a></svg><template shadowrootmode="open"><a href="/deep" target="_self">d</a></template></template></div>';
    const { html: out, missing } = markEmailHtml(html, ['Total 1'], new Map([[1, [{ kind: 'line', field: 'total' }]]]));
    expect(missing).toEqual([]);
    expect(out.toLowerCase()).not.toContain('<template');
    expect(out).not.toContain('/api/v1/x');
    expect(out).not.toContain('/app');
    expect(out).not.toContain('/svg');
    expect(out).not.toContain('/deep');
  });

  it('reads a <br> as the end of a line, as the server does', () => {
    const { html: out, missing } = markEmailHtml('<td>Order<br>Total</td>', ['Order Total'], marksOf([
      [1, [{ kind: 'value', field: 'total', start: 6, end: 11 }]],
    ]));
    expect(missing).toEqual([]);
    expect(parse(out).querySelector('[data-mz-value]')?.textContent).toBe('Total');
  });

  it('leaves the document as it was when nothing is marked', () => {
    const { html: out, missing } = markEmailHtml('<p>Hi</p>', ['Hi'], new Map());
    expect(missing).toEqual([]);
    expect(parse(out).querySelector('[data-mz]')).toBeNull();
  });

  it('gives items their tint', () => {
    const { html: out } = markEmailHtml('<p>Pen 1</p><p>Ink 2</p>', ['Pen 1', 'Ink 2'], marksOf([
      [1, [{ kind: 'item', field: 'items', tint: 0 }]],
      [2, [{ kind: 'item', field: 'items', tint: 1 }]],
    ]));
    expect([...parse(out).querySelectorAll('[data-mz-item]')].map((el) => el.getAttribute('data-mz-tint'))).toEqual(['0', '1']);
  });
});

describe('markup that changes when it is parsed again', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A parser whose re-parses grow a refresh, as a mutation-XSS payload does in a real browser. */
  function mutatingParser(times: number) {
    const original = DOMParser.prototype.parseFromString;
    let calls = 0;
    vi.spyOn(DOMParser.prototype, 'parseFromString').mockImplementation(function (this: DOMParser, text, type) {
      const doc = original.call(this, text, type);
      calls += 1;
      if (calls > 1 && calls <= times + 1) {
        const meta = doc.createElement('meta');
        meta.setAttribute('http-equiv', 'refresh');
        meta.setAttribute('content', '0;url=/api/v1/x');
        doc.head.appendChild(meta);
      }
      return doc;
    });
  }

  it('cleans again what a re-parse brings back, until it holds still', () => {
    mutatingParser(1);
    const { html: out, unsafe } = markEmailHtml('<p>Total 1</p>', ['Total 1'], new Map([[1, [{ kind: 'line', field: 'total' }]]]));
    expect(unsafe).toBeUndefined();
    expect(out).not.toContain('http-equiv');
    expect(out).toContain('data-mz-line="total"');
  });

  it('shows the lines as text, and marks nothing, when the email never holds still', () => {
    mutatingParser(99);
    const lines = ['Total 1', '<b>not markup</b>'];
    const { html: out, unsafe, missing } = markEmailHtml('<p>Total 1</p>', lines, new Map([[1, [{ kind: 'line', field: 'total' }]]]));
    expect(unsafe).toBe(true);
    expect(missing).toEqual([1]);
    vi.restoreAllMocks();
    const doc = parse(out);
    expect(doc.querySelector('pre')?.textContent).toBe('Total 1\n<b>not markup</b>');
    expect(doc.querySelector('b')).toBeNull();
    expect(doc.querySelector('meta')).toBeNull();
  });

  it('draws an item on an image with its tint', () => {
    const { html: out } = markEmailHtml('<img alt="Widget" src="data:,">', ['[image: Widget]'], new Map([
      [1, [{ kind: 'item', field: 'items', tint: 1 }]],
    ]));
    expect(parse(out).querySelector('img')?.getAttribute('data-mz-tint')).toBe('1');
  });
});

describe('the focus rules', () => {
  it('select every kind of mark of one field', () => {
    expect(focusSelector('total')).toContain('[data-mz-value~="total"]');
    expect(focusSelector('total')).toContain('[data-mz-section~="total"]');
  });

  it('are empty with no field focused, and let nothing but a field name into the CSS', () => {
    expect(focusStyles(null)).toBe('');
    expect(focusStyles('total"]{x}')).not.toContain('"]{x}');
  });
});
