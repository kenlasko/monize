import { test as base, expect, type Page } from '@playwright/test';
import { loginUser } from './helpers/auth';
import {
  createApiClient,
  registerViaApi,
  type ApiClient,
  type TestUser,
} from './helpers/api';
import { ADMIN_CREDS } from './helpers/admin-creds';

// The zustand persist key of frontend/src/store/authStore.ts.
const AUTH_STORAGE_KEY = 'auth-storage';

type Fixtures = {
  /** A fresh user (unique email per test), authenticated in the browser. */
  user: TestUser;
  /** CSRF-aware API client reusing the current user's authenticated cookies. */
  api: ApiClient;
  /** A page already logged in -- just `goto` the route under test. */
  authedPage: Page;
  /** The known admin's credentials (registered in global setup as user #1). */
  adminUser: TestUser;
  /** A page logged in as the admin, in its own browser context. */
  adminPage: Page;
};

export const test = base.extend<Fixtures>({
  // Register over the API, which sets the auth cookies on the context the page
  // shares, then hand the page the one thing an API login leaves out: the
  // persisted `isAuthenticated` flag (authStore persists only that, under
  // `auth-storage`, and re-fetches the profile through the cookie when it sees
  // it). Driving /register and its two onboarding steps in every test cost a
  // few seconds each; tests/auth.spec.ts still registers through the UI.
  //
  // The flag is written only while the key is absent, so once the store has
  // persisted its own state (a logout writes `false`) the script stays out of
  // the way. The page is left unnavigated: every test opens its own route.
  user: async ({ page }, use) => {
    await page.addInitScript((key) => {
      if (window.localStorage.getItem(key) === null) {
        window.localStorage.setItem(
          key,
          JSON.stringify({ state: { isAuthenticated: true }, version: 0 }),
        );
      }
    }, AUTH_STORAGE_KEY);
    const user = await registerViaApi(page.request);
    await use(user);
  },
  api: async ({ page, user }, use) => {
    void user; // ensure registration ran first (cookies/CSRF primed)
    await use(createApiClient(page.request));
  },
  authedPage: async ({ page, user }, use) => {
    void user;
    await use(page);
  },
  adminUser: async ({}, use) => {
    await use(ADMIN_CREDS);
  },
  // The admin lives in its own context so it never collides with a test's
  // per-test user in the default `page`.
  adminPage: async ({ browser, adminUser }, use) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await loginUser(page, adminUser.email, adminUser.password);
    await use(page);
    await context.close();
  },
});

export { expect };
