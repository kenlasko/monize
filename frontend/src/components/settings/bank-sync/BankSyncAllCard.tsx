"use client";

import { useCallback, useEffect, useId, useState } from "react";
import toast from "react-hot-toast";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { bankSyncApi } from "@/lib/bank-sync";
import { isUnknownSyncOutcome } from "@/lib/bank-sync-outcome";
import { getErrorMessage } from "@/lib/errors";
import type { BankSyncConnection, BankSyncSchedule } from "@/types/bank-sync";
import { useBankSyncToast } from "./useBankSyncToast";

interface BankSyncAllCardProps {
  /** Every connection, of either provider. */
  connections: readonly BankSyncConnection[];
  disabled?: boolean;
  /** Reload connections and accounts after a sync. */
  onChanged: () => Promise<void> | void;
}

/**
 * What acts on every bank together: "Sync all banks", which shares one
 * SimpleFIN download between them as the daily sync does, and the time of day
 * the daily sync runs (docs/specs/bank-sync.md section 8). Nothing to show
 * until an active connection has a linked account.
 */
export function BankSyncAllCard({
  connections,
  disabled = false,
  onChanged,
}: BankSyncAllCardProps) {
  const t = useTranslations("settings.bankSync.all");
  const tSync = useTranslations("settings.bankSync.sync");
  const notifySync = useBankSyncToast();
  const hintId = useId();
  const [syncing, setSyncing] = useState(false);

  const linked = connections
    .filter((connection) => connection.status === "active")
    .flatMap((connection) => connection.accounts)
    .filter((account) => account.accountId !== null);
  if (linked.length === 0) return null;
  // Some waiting for their first import do not hold up the others: the server
  // leaves them out and the toast names them. All of them waiting is nothing
  // to sync.
  const nothingToSync = linked.every((account) => account.needsPreview);

  const handleSyncAll = async () => {
    setSyncing(true);
    try {
      notifySync(await bankSyncApi.syncAll(), linked);
    } catch (error) {
      toast.error(
        isUnknownSyncOutcome(error)
          ? tSync("outcomeUnknown")
          : getErrorMessage(error, t("syncFailed")),
      );
    } finally {
      setSyncing(false);
      await onChanged();
    }
  };

  return (
    <Card padding="md" className="mb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {t("title")}
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {t("description")}
          </p>
        </div>
        <Button
          type="button"
          className="w-full sm:w-auto"
          onClick={handleSyncAll}
          disabled={disabled || syncing || nothingToSync}
          aria-describedby={nothingToSync ? hintId : undefined}
        >
          {syncing ? t("syncing") : t("syncAll")}
        </Button>
      </div>
      {nothingToSync && (
        <p
          id={hintId}
          className="mt-2 text-sm text-gray-600 dark:text-gray-300"
        >
          {t("needsPreview")}
        </p>
      )}
      <DailySyncTime disabled={disabled} />
    </Card>
  );
}

type Loaded =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; schedule: BankSyncSchedule };

/**
 * The daily sync time. A time box changes with every part typed ("2", then
 * "20"), so it saves when the reader leaves it or presses Enter rather than on
 * each change, and goes back to the stored time when it is emptied or refused.
 */
function DailySyncTime({ disabled }: { disabled: boolean }) {
  const t = useTranslations("settings.bankSync.all");
  const tFailed = useTranslations("settings.bankSync.loadFailed");
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(
    () =>
      bankSyncApi
        .getSchedule()
        .then((schedule) => {
          setLoaded({ state: "ready", schedule });
          setDraft(schedule.time);
        })
        .catch(() => setLoaded({ state: "failed" })),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (loaded.state === "loading") return null;
  if (loaded.state === "failed") {
    return (
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {t("timeLoadFailed")}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void load()}
        >
          {tFailed("retry")}
        </Button>
      </div>
    );
  }

  const { schedule } = loaded;
  const commit = async () => {
    if (saving || draft === schedule.time) return;
    if (draft === "") {
      setDraft(schedule.time);
      return;
    }
    setSaving(true);
    try {
      const saved = await bankSyncApi.updateSchedule(draft);
      setLoaded({ state: "ready", schedule: saved });
      setDraft(saved.time);
      toast.success(t("timeSaved"));
    } catch (error) {
      setDraft(schedule.time);
      toast.error(getErrorMessage(error, t("timeFailed")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-4 max-w-md">
      <Input
        id="bank-sync-time"
        type="time"
        label={t("timeLabel", { timezone: schedule.timezone })}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") void commit();
        }}
        disabled={disabled || saving}
      />
      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        {t("timeHelp")}
      </p>
    </div>
  );
}
