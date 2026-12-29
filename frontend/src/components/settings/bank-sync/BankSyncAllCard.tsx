"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { bankSyncApi } from "@/lib/bank-sync";
import { isUnknownSyncOutcome } from "@/lib/bank-sync-outcome";
import { getErrorMessage } from "@/lib/errors";
import { formatNameList } from "@/lib/helpers/format-name-list";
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
  const tAccount = useTranslations("settings.bankSync.account");
  const locale = useLocale();
  const notifySync = useBankSyncToast();
  const hintId = useId();
  const [syncing, setSyncing] = useState(false);

  const banks = connections
    .filter((connection) => connection.status === "active")
    .map((connection) => ({
      id: connection.id,
      name: connection.institutionName,
      linked: connection.accounts.filter(
        (account) => account.accountId !== null,
      ),
    }))
    .filter((bank) => bank.linked.length > 0);
  const linked = banks.flatMap((bank) => bank.linked);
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
        <div
          id={hintId}
          className="mt-2 text-sm text-gray-600 dark:text-gray-300"
        >
          <p>{t("needsPreview")}</p>
          <ul className="list-disc pl-5">
            {banks.map((bank) => (
              <li key={bank.id}>
                {t("waitingAccounts", {
                  bank: bank.name,
                  accounts: formatNameList(
                    locale,
                    bank.linked.map(
                      (account) =>
                        account.displayName ||
                        account.identifierMasked ||
                        tAccount("unnamed"),
                    ),
                  ),
                })}
              </li>
            ))}
          </ul>
        </div>
      )}
      <DailySyncTime disabled={disabled} />
    </Card>
  );
}

type Loaded =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; schedule: BankSyncSchedule };

/** How long the time box rests before a change to it is saved. */
export const TIME_SAVE_DELAY_MS = 1500;

/**
 * The daily sync time, saved as it changes. A time box also changes with every
 * part typed ("2", then "20"), so a change waits for a pause; leaving the box,
 * Enter and leaving the page save it at once. A phone's picker can close
 * without the box ever losing focus, so waiting for that alone would lose the
 * choice. A refused or emptied time goes back to the stored one.
 */
function DailySyncTime({ disabled }: { disabled: boolean }) {
  const t = useTranslations("settings.bankSync.all");
  const tFailed = useTranslations("settings.bankSync.loadFailed");
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [draft, setDraft] = useState("");
  /** The time the server last said it holds: what a refused save goes back to. */
  const confirmed = useRef("");
  /** The time last sent, or the confirmed one when that save was refused. */
  const sent = useRef("");
  /** Numbers the saves, so a refused one knows whether a later one stands. */
  const saves = useRef(0);
  /** A change not sent yet. */
  const pending = useRef<{
    time: string;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  /** Saves go out one at a time, so the last choice is the last written. */
  const queue = useRef<Promise<void>>(Promise.resolve());

  const load = useCallback(
    () =>
      bankSyncApi
        .getSchedule()
        .then((schedule) => {
          confirmed.current = schedule.time;
          sent.current = schedule.time;
          setLoaded({ state: "ready", schedule });
          setDraft(schedule.time);
        })
        .catch(() => setLoaded({ state: "failed" })),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const savePending = useCallback(() => {
    if (!pending.current) return;
    const { time, timer } = pending.current;
    clearTimeout(timer);
    pending.current = null;
    if (time === "" || time === sent.current) return;
    sent.current = time;
    saves.current += 1;
    const save = saves.current;
    queue.current = queue.current.then(async () => {
      try {
        await bankSyncApi.updateSchedule(time);
        confirmed.current = time;
        toast.success(t("timeSaved"));
      } catch (error) {
        // Back to what the server holds, unless a later save is on its way.
        if (saves.current === save) {
          sent.current = confirmed.current;
          if (!pending.current) setDraft(confirmed.current);
        }
        toast.error(getErrorMessage(error, t("timeFailed")));
      }
    });
  }, [t]);

  const latestSave = useRef(savePending);
  useEffect(() => {
    latestSave.current = savePending;
  }, [savePending]);
  useEffect(() => () => latestSave.current(), []);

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

  const handleChange = (time: string) => {
    setDraft(time);
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = {
      time,
      timer: setTimeout(() => latestSave.current(), TIME_SAVE_DELAY_MS),
    };
  };
  const handleLeave = () => {
    savePending();
    if (draft === "") setDraft(sent.current);
  };

  return (
    <div className="mt-4 max-w-md">
      <Input
        id="bank-sync-time"
        type="time"
        label={t("timeLabel", { timezone: loaded.schedule.timezone })}
        value={draft}
        onChange={(event) => handleChange(event.target.value)}
        onBlur={handleLeave}
        onKeyDown={(event) => {
          if (event.key === "Enter") savePending();
        }}
        disabled={disabled}
      />
      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        {t("timeHelp")}
      </p>
    </div>
  );
}
