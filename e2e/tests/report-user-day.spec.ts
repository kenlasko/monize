import { test, expect } from '../fixtures';

// Refs #2365 item 4: a report's "Last 30 Days" window ends on the USER's day,
// not the server's. The zone is chosen by the current UTC hour so the user's
// calendar date always differs from the server's UTC date while the test runs.
function zoneWithDifferentDay(): string {
  return new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago';
}

function dayIn(zone: string, at = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

test.describe('Report date range follows the user day', () => {
  test('custom report Last 30 Days ends on the user day', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    const zone = zoneWithDifferentDay();
    const utcDay = new Date().toISOString().slice(0, 10);
    expect(dayIn(zone)).not.toBe(utcDay);

    await api.patch('/users/preferences', { timezone: zone, dateFormat: 'YYYY-MM-DD' });
    const report = await api.post<{ id: string }>('/reports/custom', {
      name: `User Day ${Date.now()}`,
      timeframeType: 'LAST_30_DAYS',
    });

    const expectedEnd = dayIn(zone);
    await page.goto(`/reports/custom/${report.id}`);

    const range = page.locator('span', { hasText: /Last 30 Days\s*\(\d{4}-\d{2}-\d{2}/ }).first();
    await expect(range).toBeVisible({ timeout: 15000 });
    await expect(range).toContainText(`– ${expectedEnd})`);
    await page.screenshot({ path: testInfo.outputPath('report-user-day.png'), fullPage: true });
  });
});
