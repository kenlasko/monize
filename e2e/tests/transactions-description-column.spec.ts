import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import { createAccount, createTransaction } from '../helpers/factories';
import { uniqueId } from '../helpers/api';

// Issue #2992: the register's Description column used to appear only once the
// register itself was 1536px wide, so a 1600px window dropped it beside
// hundreds of pixels of padded slack. It is now drawn whenever the rows on the
// page leave it room, measured in the browser -- so only a real layout can
// check it. Two things must hold at every width: a drawn Description never
// pushes the table past the register (Status and Actions stay on screen), and
// at Compact a long payee is never cut shorter than its 280px claim to make
// room for Description (Payee outranks Description for width). Below about
// 1150px the register overflows with no Description in it at all; that is the
// columns every register has, not this one.

const LONG_PAYEE = 'A Remarkably Long Payee Name For The Register';

/** The register's scroll wrapper: how far the table overflows it. */
async function overflowPx(page: Page): Promise<number> {
  return page
    .getByRole('columnheader', { name: /^payee/i })
    .evaluate((th) => {
      const wrapper = th.closest('table')!.parentElement!;
      return wrapper.scrollWidth - wrapper.clientWidth;
    });
}



async function seed(api: Parameters<typeof createAccount>[0]) {
  const cash = await createAccount(api, { name: `Cash ${uniqueId()}`, accountType: 'CASH' });
  const chequing = await createAccount(api, { name: `Chequing ${uniqueId()}` });
  const notes = ['Lunch with the team', 'Weekly groceries', 'Fill up before the trip', 'Refill'];
  for (let i = 0; i < 8; i++) {
    await createTransaction(api, {
      accountId: i % 2 === 0 ? cash.id : chequing.id,
      amount: -(i + 1) * 3,
      payeeName: i === 0 ? LONG_PAYEE : `Shop ${i}`,
      description: notes[i % notes.length],
    });
  }
  return { cash };
}

test.describe('the register Description column', () => {
  test('is shown on one account at a 1600px window, where a fixed breakpoint dropped it', async ({
    authedPage: page,
    api,
  }) => {
    const { cash } = await seed(api);
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto(`/transactions?accountId=${cash.id}`);

    await expect(page.getByRole('columnheader', { name: /description/i })).toBeVisible();
    await expect(page.getByText('Lunch with the team').first()).toBeVisible();
    expect(await overflowPx(page)).toBeLessThanOrEqual(1);
  });

  test('never overflows the register when drawn, nor cuts a Compact payee to make room', async ({
    authedPage: page,
    api,
  }) => {
    // One account, so no Account column: Description finds room from about a
    // 1280px window, where 20cqw alone (~236px) would cut the payee short.
    const { cash } = await seed(api);
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto(`/transactions?accountId=${cash.id}`);
    await expect(page.getByRole('columnheader', { name: /^payee/i })).toBeVisible();
    await page.getByTitle('Toggle row density').click();
    await expect(page.getByTitle('Toggle row density')).toHaveText('Compact');

    const drawnAt: number[] = [];
    for (const width of [1100, 1280, 1366, 1440, 1600, 1920]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect(page.getByText(LONG_PAYEE, { exact: true })).toBeVisible();
      // One reading once the resize has settled: the fit decides on the
      // ResizeObserver's callback and React draws the result a frame later.
      const reading = await page.evaluate((payee) => {
        const settled = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return settled().then(() => {
          const headers = Array.from(document.querySelectorAll('thead th'));
          const description = headers.find((th) => /^description/i.test(th.textContent?.trim() ?? ''));
          const wrapper = headers[0].closest('table')!.parentElement!;
          const name = Array.from(document.querySelectorAll('tbody *')).find(
            (el) => el.children.length === 0 && el.textContent === payee,
          ) as HTMLElement;
          return {
            drawn: !!description && description.getClientRects().length > 0,
            overflow: wrapper.scrollWidth - wrapper.clientWidth,
            shown: name.clientWidth,
            full: name.scrollWidth,
          };
        });
      }, LONG_PAYEE);
      // Not vacuous: the widest window draws it.
      if (width === 1920) expect(reading.drawn, 'Description at a 1920px window').toBe(true);
      if (!reading.drawn) continue;
      expect(reading.overflow, `Description overflows a ${width}px window`).toBeLessThanOrEqual(1);
      // Beside a Description the name shows in full, or at least the 280px
      // it claims; never less to hand Description the difference.
      expect(reading.shown, `payee width beside Description at a ${width}px window`).toBeGreaterThanOrEqual(
        Math.min(reading.full, 280) - 1,
      );
      drawnAt.push(width);
    }
    test.info().annotations.push({ type: 'description drawn at', description: drawnAt.join(', ') });
  });
});
