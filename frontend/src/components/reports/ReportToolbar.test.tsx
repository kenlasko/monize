import { describe, it, expect } from 'vitest';
import { render } from '@/test/render';
import { ReportToolbar } from './ReportToolbar';

/**
 * The order issue #3098 asked of every report toolbar: scope picker, date
 * selector, then (right) the view switch and refresh / export on the first
 * row; every other control on a second row, or after the scope picker when
 * there is no date selector. jsdom applies no media queries, so the layout is
 * read off the DOM structure and the classes.
 */

const toolbar = (container: HTMLElement) => container.querySelector('[data-report-toolbar]')!;
const trailing = (container: HTMLElement) => container.querySelector('[data-report-toolbar-trailing]');
const secondary = (container: HTMLElement) => container.querySelector('[data-report-toolbar-secondary]');
const leading = (container: HTMLElement) => container.querySelector('[data-report-toolbar-leading]');
const ids = (el: Element | null) =>
  Array.from(el?.children ?? []).map((c) => {
    if (c.hasAttribute('data-report-toolbar-trailing')) return 'trailing';
    if (c.hasAttribute('data-report-toolbar-secondary')) return 'secondary';
    if (c.hasAttribute('data-report-toolbar-leading')) return 'leading';
    return c.getAttribute('data-testid');
  });

describe('ReportToolbar', () => {
  it('puts the account and date first, the view and actions at the right, the rest on a second row', () => {
    const { container } = render(
      <ReportToolbar
        account={<div data-testid="account" />}
        dateRange={<div data-testid="date" />}
        view={<div data-testid="view" />}
        actions={<div data-testid="actions" />}
      >
        <div data-testid="other-1" />
        <div data-testid="other-2" />
      </ReportToolbar>,
    );

    expect(ids(toolbar(container))).toEqual(['leading', 'trailing', 'secondary']);
    expect(ids(leading(container))).toEqual(['account', 'date']);
    expect(ids(trailing(container))).toEqual(['view', 'actions']);
    expect(trailing(container)!.className).toContain('sm:ml-auto');
    expect(ids(secondary(container))).toEqual(['other-1', 'other-2']);
    expect(secondary(container)!.className).toContain('w-full');
    // On a phone refresh / export stay under every selector, second row included.
    expect(trailing(container)!.className).toContain('order-last');
    expect(trailing(container)!.className).toContain('sm:order-none');
  });

  it('keeps the other controls on the first row, after the account, without a date selector', () => {
    const { container } = render(
      <ReportToolbar account={<div data-testid="account" />} actions={<div data-testid="actions" />}>
        <div data-testid="other" />
      </ReportToolbar>,
    );

    expect(ids(toolbar(container))).toEqual(['leading', 'trailing']);
    expect(ids(leading(container))).toEqual(['account', 'other']);
    expect(secondary(container)).toBeNull();
    expect(trailing(container)!.className).not.toContain('order-last');
  });

  it('keeps refresh and export on the first row however wide the leading controls are', () => {
    const { container } = render(
      <ReportToolbar account={<div data-testid="account" />} dateRange={<div data-testid="date" />} actions={<div />} />,
    );

    // A zero flex basis: the leading group never pushes the trailing one onto
    // a line of its own; its controls wrap inside it instead.
    expect(leading(container)!.className).toContain('sm:basis-0');
    expect(leading(container)!.className).toContain('sm:flex-1');
    expect(leading(container)!.className).toContain('min-w-0');
    expect(leading(container)!.className).toContain('flex-wrap');
    expect(trailing(container)!.className).toContain('sm:shrink-0');
    // ...and it keeps its own height on that line rather than stretching over
    // every line the leading group wraps to.
    expect(trailing(container)!.className).toContain('sm:self-start');
    expect(trailing(container)!.className).not.toContain('self-stretch');
  });

  it('draws no second row when the only extra control is not rendered', () => {
    const show = false;
    const { container } = render(
      <ReportToolbar dateRange={<div data-testid="date" />} actions={<div data-testid="actions" />}>
        {show && <div data-testid="other" />}
      </ReportToolbar>,
    );

    expect(ids(toolbar(container))).toEqual(['leading', 'trailing']);
    expect(ids(leading(container))).toEqual(['date']);
    expect(secondary(container)).toBeNull();
  });

  it('draws no trailing group when there is neither a view switch nor actions', () => {
    const { container } = render(<ReportToolbar account={<div data-testid="account" />} />);

    expect(trailing(container)).toBeNull();
  });

  it('aligns labelled fields on their inputs and lets the trailing group keep its own height', () => {
    const { container } = render(
      <ReportToolbar align="end" account={<div data-testid="account" />} actions={<div data-testid="actions" />} />,
    );

    expect(toolbar(container).className).toContain('items-end');
    expect(trailing(container)!.className).not.toContain('sm:self-stretch');
  });

  it('aligns on the first line of text when asked, without stretching the trailing group', () => {
    const { container } = render(
      <ReportToolbar align="baseline" dateRange={<div data-testid="date" />} actions={<div data-testid="actions" />} />,
    );

    expect(toolbar(container).className).toContain('items-baseline');
    expect(trailing(container)!.className).not.toContain('sm:self-stretch');
  });
});
