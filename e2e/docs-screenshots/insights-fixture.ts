import type { Page } from "@playwright/test";

// The Spending Insights an AI provider writes. The capture stack has no
// provider that can answer (see ai.spec.ts), so the pictures of a list with
// insights in it draw the list from this fixture, the way
// settings-and-security.spec.ts draws Connected Apps: only the browser's own
// GET /ai/insights is answered, nothing is stored, and Dismiss and Refresh are
// never clicked. The insights are of the kinds the daily analysis writes, about
// spending the demo data holds.

const HOUR = 60 * 60 * 1000;

interface FixtureInsight {
  id: string;
  type: string;
  severity: "info" | "warning" | "alert";
  title: string;
  description: string;
}

const INSIGHTS: FixtureInsight[] = [
  {
    id: "restaurants",
    type: "anomaly",
    severity: "alert",
    title: "Restaurant spending is well above normal",
    description:
      "Restaurants and takeout came to about twice your six-month monthly average this month, most of it Uber Eats orders in the last two weeks.",
  },
  {
    id: "groceries-pace",
    type: "budget_pace",
    severity: "warning",
    title: "Groceries are ahead of budget pace",
    description:
      "Groceries has used most of this month's budget with almost two weeks to go. At this pace the category ends the month over budget.",
  },
  {
    id: "streaming",
    type: "subscription",
    severity: "info",
    title: "Three streaming subscriptions",
    description:
      "Netflix, Spotify and Disney+ together cost $48.97 a month, about $590 a year. Check whether you still use all three.",
  },
  {
    id: "utilities",
    type: "seasonal",
    severity: "info",
    title: "Heating season has started",
    description:
      "Enbridge Gas bills rise every winter in your history. Expect the next three to be higher than the summer ones.",
  },
];

/** The list `GET /ai/insights` answers, generated three hours ago. */
function insightsResponse(now = Date.now()) {
  const generatedAt = new Date(now - 3 * HOUR).toISOString();
  const expiresAt = new Date(now + 7 * 24 * HOUR - 3 * HOUR).toISOString();
  return {
    insights: INSIGHTS.map((insight) => ({
      ...insight,
      id: `docs-insight-${insight.id}`,
      data: {},
      isDismissed: false,
      generatedAt,
      expiresAt,
      createdAt: generatedAt,
    })),
    total: INSIGHTS.length,
    lastGeneratedAt: generatedAt,
    isGenerating: false,
  };
}

/** Answer the page's insights list from the fixture until `page.unrouteAll()`. */
export async function showFixtureInsights(page: Page): Promise<void> {
  await page.route(/\/api\/v1\/ai\/insights(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({ json: insightsResponse() });
  });
}
