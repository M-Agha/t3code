import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { useEffect, useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { SettingsRow } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import { toastManager } from "../components/ui/toast";
import {
  phoneAlertsStatusAtom,
  otherDevicesAlerts,
  sendTestAlert,
  turnPhoneAlertsOff,
  turnPhoneAlertsOn,
} from "./phoneAlerts";
import { showsPhoneAlertsRow } from "./phoneAlerts.logic";

/** Fork-only (FORK.md, "Phone alerts"): Web Push on this phone or iPad, shown only there. */
export function PhoneAlertsSettings() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const status = useAtomValue(phoneAlertsStatusAtom);
  const [testing, setTesting] = useState(false);
  if (!showsPhoneAlertsRow()) return <OtherDevicesRow />;

  const on = status.setting.on && status.permission === "granted";
  const state =
    status.support === "home-screen" ? (
      <T>Add Tundra to the Home Screen (Share, then Add to Home Screen) and open it from there.</T>
    ) : status.support !== "supported" ? (
      <T>This browser cannot receive alerts.</T>
    ) : status.permission === "denied" ? (
      <T>Blocked by the browser. Allow notifications for this site in its settings.</T>
    ) : status.unreachable.length > 0 ? (
      <T>
        Not reachable: <Var>{status.unreachable.join(", ")}</Var>
      </T>
    ) : on ? (
      <T>On. Alerts arrive with Tundra closed.</T>
    ) : (
      <T>Off.</T>
    );

  const test = async () => {
    setTesting(true);
    const { sent, failed } = await sendTestAlert().finally(() => setTesting(false));
    toastManager.add(
      sent.length === 0
        ? {
            type: "error",
            title: gt`Test alert not sent`,
            description:
              failed.length === 0 ? gt`No server has this device's alerts.` : failed.join(", "),
          }
        : failed.length === 0
          ? { type: "success", title: gt`Test alert sent`, description: sent.join(", ") }
          : {
              type: "warning",
              title: gt`Test alert sent by some servers, not by`,
              description: failed.join(", "),
            },
    );
  };

  return (
    <>
      <SettingsRow
        {...setting("phone-alerts")}
        description={
          <>
            <T>
              An alert on this device when a thread waits for your answer or approval, or a run
              fails.
            </T>{" "}
            {state}
          </>
        }
        control={
          <Switch
            checked={on}
            disabled={
              status.busy || status.support !== "supported" || status.permission === "denied"
            }
            onCheckedChange={(checked) => {
              void (checked ? turnPhoneAlertsOn(m) : turnPhoneAlertsOff());
            }}
            aria-label={gt`Alerts on this device`}
          />
        }
      />
      {on ? (
        <>
          <SettingsRow
            {...setting("phone-alerts-finished")}
            description={<T>Also when a run finishes without asking anything.</T>}
            control={
              <Switch
                checked={status.setting.finished}
                disabled={status.busy}
                onCheckedChange={(checked) => void turnPhoneAlertsOn(m, checked)}
                aria-label={gt`Also when a run finishes`}
              />
            }
          />
          <SettingsRow
            {...setting("phone-alerts-test")}
            description={<T>Sends one alert from each server now.</T>}
            control={
              <Button variant="outline" size="sm" disabled={testing} onClick={() => void test()}>
                <T>Send a test alert</T>
              </Button>
            }
          />
        </>
      ) : null}
      <OtherDevicesRow />
    </>
  );
}

/**
 * "Turn off alerts on my other devices", in the desktop app too: shown while a server holds a
 * subscription this device could remove. It names no number: one phone has a subscription with
 * each server, and no server can tell which rows are one phone. The rejected per-device list is in
 * FORK.md.
 */
export function OtherDevicesRow({
  load = otherDevicesAlerts,
}: {
  readonly load?: typeof otherDevicesAlerts;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Counts the servers' subscriptions once on opening Settings: a server's state, not the app's.
  useEffect(() => {
    let live = true;
    void load(false).then((result) => {
      if (live) setShown(result.count > 0);
    });
    return () => {
      live = false;
    };
  }, [load]);
  if (!shown) return null;

  const turnOff = async () => {
    setBusy(true);
    try {
      const result = await load(true);
      // Counted again: a server that refused or did not answer keeps the row, to press again.
      const after = await load(false);
      setShown(after.count > 0 || result.unanswered.length > 0);
      toastManager.add({
        type: result.failed.length === 0 ? "success" : "warning",
        // Nothing removed and someone failed: say so, never that they were turned off.
        title:
          result.count === 0 && result.failed.length > 0
            ? result.answered > 0
              ? gt`Nothing turned off`
              : gt`No server answered`
            : gt`Alerts turned off on your other devices`,
        ...(result.failed.length === 0
          ? {}
          : { description: gt`No answer from ${{ servers: result.failed.join(", ") }}` }),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsRow
      {...setting("phone-alerts-others")}
      description={
        <T>
          Alerts also reach other devices. A paired device of yours turns them back on when it next
          opens Tundra. For a lost phone, remove it in Sharing and access.
        </T>
      }
      control={
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void turnOff()}>
          <T>Turn off</T>
        </Button>
      }
    />
  );
}
