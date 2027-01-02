"use client";

import { Select } from "@/components/ui/Select";
import { SimplefinSettingsCard } from "@/components/settings/bank-sync/SimplefinSettingsCard";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackToSettingsLink } from "@/components/settings/BackToSettingsLink";
import { useTranslations } from "next-intl";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { PageLayout } from "@/components/layout/PageLayout";
import { PageHeader } from "@/components/layout/PageHeader";
import { BankSyncAllCard } from "@/components/settings/bank-sync/BankSyncAllCard";
import { BankSyncConnectDialog } from "@/components/settings/bank-sync/BankSyncConnectDialog";
import { BankSyncConnectionCard } from "@/components/settings/bank-sync/BankSyncConnectionCard";
import { BankSyncDecisionLogCard } from "@/components/settings/bank-sync/BankSyncDecisionLogCard";
import { BankSyncLinkedAccounts } from "@/components/settings/bank-sync/BankSyncLinkedAccounts";
import { useBankSyncLink } from "@/components/settings/bank-sync/useBankSyncLink";
import { BankSyncCredentialsCard } from "@/components/settings/bank-sync/BankSyncCredentialsCard";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { useDemoMode } from "@/hooks/useDemoMode";
import { accountsApi } from "@/lib/accounts";
import { bankSyncApi } from "@/lib/bank-sync";
import type { Account } from "@/types/account";
import type { BankSyncConnection, BankSyncStatus } from "@/types/bank-sync";

export default function BankSyncSettingsPage() {
  return (
    <ProtectedRoute>
      {/* The page reads a notification's link through useSearchParams. */}
      <Suspense fallback={<LoadingSpinner />}>
        <BankSyncSettingsContent />
      </Suspense>
    </ProtectedRoute>
  );
}

/** One read of the page: settled, with its answer or with the fact it failed. */
type Loaded<T> =
  { state: "loading" } | { state: "failed" } | { state: "ready"; data: T };

interface ConnectionsData {
  connections: BankSyncConnection[];
  accounts: Account[];
}

/** Active linked accounts determine the default; autoSync only selects the cadence. */
function defaultProvider(connections: Loaded<ConnectionsData>): string {
  if (connections.state !== "ready") return "enable_banking";
  const openAccountIds = new Set(
    connections.data.accounts
      .filter((account) => !account.isClosed)
      .map((account) => account.id),
  );
  const liveConnections = connections.data.connections.filter(
    (connection) =>
      connection.status === "active" &&
      connection.accounts.some(
        (account) =>
          account.accountId !== null && openAccountIds.has(account.accountId),
      ),
  );
  return liveConnections.length > 0 &&
    liveConnections.every((connection) => connection.provider === "simplefin")
    ? "simplefin"
    : "enable_banking";
}

function BankSyncSettingsContent() {
  const t = useTranslations("settings.bankSync");
  const isDemoMode = useDemoMode();
  const [status, setStatus] = useState<Loaded<BankSyncStatus>>({
    state: "loading",
  });
  const [connections, setConnections] = useState<Loaded<ConnectionsData>>({
    state: "loading",
  });
  // A manual choice wins over defaults, including a late connections response.
  const [selectedProvider, setProvider] = useState<string | null>(null);
  const provider = selectedProvider ?? defaultProvider(connections);
  const [showConnect, setShowConnect] = useState(false);
  // A notification's link selects the provider of the account it names.
  const {
    arrived: linkArrived,
    consume: consumeLink,
    focus,
    list: linkedList,
    show: showAccount,
    handled: handleFocused,
  } = useBankSyncLink(setProvider);
  // Guards a reload against an older one landing after it.
  const connectionsRequest = useRef(0);

  const loadStatus = useCallback(
    () =>
      bankSyncApi
        .getStatus()
        .then((data) => setStatus({ state: "ready", data }))
        .catch(() => setStatus({ state: "failed" })),
    [],
  );

  // The accounts are read with the connections because the link picker needs
  // both: a connection list without the accounts to link it to is a list whose
  // controls cannot work, so either failing is one failure with one retry.
  const loadConnections = useCallback(() => {
    const request = ++connectionsRequest.current;
    return Promise.all([bankSyncApi.listConnections(), accountsApi.getAll()])
      .then(([connectionList, accounts]) => {
        if (request !== connectionsRequest.current) return;
        setConnections({
          state: "ready",
          data: { connections: connectionList, accounts },
        });
        consumeLink(connectionList);
      })
      .catch(() => {
        if (request !== connectionsRequest.current) return;
        setConnections({ state: "failed" });
      });
  }, [consumeLink]);

  useEffect(() => {
    void loadStatus();
    void loadConnections();
  }, [loadStatus, loadConnections]);
  // A link that arrives while the page is open is applied to a fresh read.
  useEffect(() => {
    if (linkArrived) void loadConnections();
  }, [linkArrived, loadConnections]);

  const retryStatus = () => {
    setStatus({ state: "loading" });
    void loadStatus();
  };
  const retryConnections = () => {
    setConnections({ state: "loading" });
    void loadConnections();
  };

  // A reload after a write keeps the rows on screen instead of blanking them.
  const reloadConnections = useCallback(
    () => loadConnections(),
    [loadConnections],
  );

  const linkedAccountIds = useMemo<ReadonlySet<string>>(() => {
    const ids = new Set<string>();
    if (connections.state === "ready") {
      for (const connection of connections.data.connections) {
        for (const bankAccount of connection.accounts) {
          if (bankAccount.accountId) ids.add(bankAccount.accountId);
        }
      }
    }
    return ids;
  }, [connections]);

  const credentialsReady =
    status.state === "ready" && status.data.credentials?.privateKeySet === true;
  const listedConnection =
    linkedList && connections.state === "ready"
      ? connections.data.connections.find(
          (connection) => connection.id === linkedList.connectionId,
        )
      : undefined;

  return (
    <PageLayout>
      <main className="ui-settings-main max-w-4xl mx-auto px-(--page-gutter) pt-6 pb-8">
        <BackToSettingsLink label={t("backLink")} />

        <PageHeader title={t("title")} subtitle={t("subtitle")} help="bankSync" />

        {isDemoMode && (
          <div className="bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 rounded-lg p-6 mb-6">
            <h2 className="text-lg font-semibold text-amber-800 dark:text-amber-200 mb-2">
              {t("demoRestricted.heading")}
            </h2>
            <p className="text-sm text-amber-700 dark:text-amber-300">
              {t("demoRestricted.body")}
            </p>
          </div>
        )}

        {linkedList && listedConnection && (
          <BankSyncLinkedAccounts
            connection={listedConnection}
            kind={linkedList.kind}
            disabled={isDemoMode}
            onShow={(bankAccountId, review) => {
              setProvider(listedConnection.provider);
              showAccount(bankAccountId, review);
            }}
          />
        )}

        {connections.state === "ready" && (
          <BankSyncAllCard
            connections={connections.data.connections}
            disabled={isDemoMode}
            onChanged={reloadConnections}
          />
        )}

        <div className="mb-6">
          <Select
            label={t("simplefin.provider")}
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
            options={[
              { value: "enable_banking", label: t("simplefin.enableBanking") },
              { value: "simplefin", label: t("simplefin.title") },
            ]}
          />
        </div>
        {provider === "simplefin" && (
          <SimplefinSettingsCard
            key="simplefin"
            disabled={isDemoMode}
            onChanged={reloadConnections}
          />
        )}
        {provider === "enable_banking" && status.state === "loading" && (
          <LoadingSpinner />
        )}
        {provider === "enable_banking" && status.state === "failed" && (
          <LoadFailedCard
            title={t("loadFailed.title")}
            retryLabel={t("loadFailed.retry")}
            onRetry={retryStatus}
          />
        )}
        {provider === "enable_banking" && status.state === "ready" && (
          <BankSyncCredentialsCard
            status={status.data}
            disabled={isDemoMode}
            onStatusChange={(next) => setStatus({ state: "ready", data: next })}
          />
        )}

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
              {t("connections.title")}
            </h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t("connections.subtitle")}
            </p>
          </div>
          {provider === "enable_banking" && (
            <Button
              type="button"
              onClick={() => setShowConnect(true)}
              disabled={isDemoMode || !credentialsReady}
            >
              {t("connections.connect")}
            </Button>
          )}
        </div>
        {provider === "enable_banking" &&
          status.state === "ready" &&
          !credentialsReady && (
            <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">
              {t("connections.credentialsFirst")}
            </p>
          )}

        {connections.state === "loading" && <LoadingSpinner />}
        {connections.state === "failed" && (
          <LoadFailedCard
            title={t("connections.loadFailed")}
            retryLabel={t("loadFailed.retry")}
            onRetry={retryConnections}
          />
        )}
        {connections.state === "ready" &&
          (connections.data.connections.filter(
            (connection) => connection.provider === provider,
          ).length === 0 ? (
            <Card padding="md">
              <EmptyState
                title={t("connections.empty.title")}
                description={t("connections.empty.description")}
                help="bankSync"
              />
            </Card>
          ) : (
            connections.data.connections
              .filter((connection) => connection.provider === provider)
              .map((connection) => (
                <BankSyncConnectionCard
                  key={connection.id}
                  connection={connection}
                  accounts={connections.data.accounts}
                  linkedAccountIds={linkedAccountIds}
                  disabled={isDemoMode}
                  onChanged={reloadConnections}
                  // Once the card above the list has its height, so the row
                  // brought into view stays there.
                  focus={status.state === "loading" ? null : focus}
                  onFocusHandled={handleFocused}
                />
              ))
          ))}

        {connections.state === "ready" && (
          <BankSyncDecisionLogCard
            showEmpty={connections.data.connections.length > 0}
            disabled={isDemoMode}
            onChanged={reloadConnections}
          />
        )}

        {showConnect && provider === "enable_banking" && (
          <BankSyncConnectDialog
            isOpen={showConnect}
            onClose={() => setShowConnect(false)}
          />
        )}
      </main>
    </PageLayout>
  );
}

function LoadFailedCard({
  title,
  retryLabel,
  onRetry,
}: {
  title: string;
  retryLabel: string;
  onRetry: () => void;
}) {
  return (
    <Card padding="md" className="mb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {title}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      </div>
    </Card>
  );
}
