import { useEffect, useState } from "react";
import { WifiIcon } from "lucide-react";
import type { WifiApResult } from "../../gen/commands/wifi_ap";
import { services } from "../../hostNetwork";
import { Button } from "../../ui/button";
import { startCloud } from "../xiaozhi";
import { usePage, useStore, useT } from "./hooks";

type Route = { ip: string; device: string };

// The firmware's SoftAP and DHCP live in the guest. The real connection leaves
// through the local server's default route, without reading a Wi-Fi password.
export function HostNetwork({ generation }: { generation: number }) {
  const page = usePage();
  const t = useT();
  const cell = useStore(page.cell);
  const service = useStore(page.service);
  const cloud = useStore(page.cloud);
  const wifi = cell?.wifi;
  const [phase, setPhase] = useState<"idle" | "busy" | "sent" | "failed" | "unreachable">("idle");
  const [route, setRoute] = useState<Route | null>(null);
  const xz = service === "xiaozhi";
  const target = services[service];
  const on = cloud === "on";
  const disconnect = on || (cloud === "lost" && !!wifi?.attached);
  const busy = phase === "busy";

  useEffect(() => {
    if (generation !== page.generation.get() || !cell || cell.rail) return;
    setPhase("idle");
    setRoute(null);
    if (cloud === "on") {
      page.actions.cloudRelay(null);
      page.cloud.set("off");
      void page.ctx.client.tryCall("net_http", { op: "unbridge" });
    }
  }, [generation, page, cell?.rail, cloud]);

  if (!generation || !cell?.rail || (!xz && (!wifi || cloud === "unavailable"))) return null;
  const current = () => generation === page.generation.get() && page.service.get() === service
    && page.loader.store.get().state !== "loading" && page.cell.get()?.rail;
  const client = page.ctx.client;
  const enable = async (active: boolean) => {
    if (generation !== page.generation.get()) return;
    if (!active) {
      page.actions.cloudRelay(null);
      page.cloud.set("off");
      setRoute(null);
      await client.call("net_http", { op: "unbridge" });
      return;
    }
    if (!current()) throw Error("device changed");
    await client.call("net_http", { op: "bridge", port: 443, host_port: target.hostPort });
    if (!current()) throw Error("device changed");
    page.actions.cloudRelay(4173);
    page.cloud.set("on");
  };
  const ready = async () => {
    if (!current() || page.cloud.get() !== "on") throw Error("relay stopped");
    const result = await (page.ctx.reader ?? client).call("net_http", { op: "status" });
    return (result.json as { lan?: { bridge?: { relay_ready?: boolean } } } | null)?.lan?.bridge?.relay_ready === true;
  };
  const setup = async () => {
    if (!current()) throw Error("device changed");
    const radio = page.cell.get()?.wifi;
    if (radio?.ip && !radio.portal) return;
    if (xz && !radio?.portal) throw Error("not in setup");
    const ap = xz
      ? { ssid: "PassportSim-Lab", bssid: "02:00:00:72:00:01" }
      : { ssid: "PassportSim-Host", bssid: "02:00:00:01:00:01" };
    // A repeated setup needs a fresh AP edge for the virtual phone.
    if (xz) {
      const list = await client.call("wifi_ap", {});
      if (current() && (list.json as WifiApResult | null)?.aps?.some(a => a.ssid === ap.ssid && a.bssid === ap.bssid)) {
        await client.call("wifi_ap", { ...ap, remove: true });
      }
    }
    if (!current()) throw Error("device changed");
    await client.call("wifi_ap", { ...ap, rssi: -43, channel: 1, auth: "open" });
  };
  const connect = async (online: boolean) => {
    if (busy || !current()) return;
    if (online && !disconnect && !page.ctx.confirm(t(xz ? "lab.consent" : "lab.siteConsent"))) return;
    setPhase("busy");

    try {
      if (disconnect) {
        await enable(false);
        setPhase("idle");
        return;
      }
      if (online) {
        const res = await fetch("/v1/network?service=" + service, {
          method: "POST", cache: "no-store", signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw Error("host offline");
        const source: Route = await res.json();
        if (!current() || !source?.ip) throw Error("route unavailable");
        setRoute(source);
        await startCloud({ enable, ready, setup });
      } else {
        await setup();
      }
      setPhase("sent");
    } catch {
      setPhase(online ? "unreachable" : "failed");
    }
  };
  const waiting = xz && !wifi?.portal && !wifi?.ip;
  return (
    <div data-host-network={service} className="flex max-w-full flex-col items-center gap-1.5 text-center text-sm">
      <div className="flex flex-wrap items-center justify-center gap-2">
        {cloud !== "unavailable" && (
          <Button data-action="wifi-cloud" disabled={busy || (!disconnect && (waiting || !!wifi?.attached))} size="sm"
            variant={on ? "outline" : "default"} onClick={() => void connect(true)}>
            <WifiIcon className="size-4" aria-hidden="true" />
            {t(busy ? "lab.pending" : disconnect ? "lab.disconnect" : "lab.cloud")}
          </Button>
        )}
        {xz && !on && !wifi?.ip && (
          <Button data-action="wifi-lab" disabled={busy || waiting || !!wifi?.attached}
            size="sm" variant="outline" onClick={() => void connect(false)}>{t("lab.connect")}</Button>
        )}
      </div>
      <div role="status" className="text-xs text-muted-foreground">
        {on && route ? (
          <>
            <div data-host-route="">{t("lab.route", { address: route.ip, device: route.device, host: target.host })}</div>
            <div>{t(xz ? "lab.online" : "lab.site")}</div>
          </>
        ) : <div>{t(xz ? (waiting ? "lab.retry" : "lab.hint") : "lab.site")}</div>}
        {wifi?.ip && <div data-guest-ip={wifi.ip}>{t("lab.guest", { ip: wifi.ip })}</div>}
        {on && wifi?.ready && <div data-host-traffic="">{t("lab.traffic", { rx: wifi.rx, tx: wifi.tx })}</div>}
        {!wifi?.ip && phase === "sent" && xz && <div>{t("lab.sent")}</div>}
      </div>
      {(phase === "unreachable" || cloud === "lost") && <p role="alert">{t("lab.unavailable")}</p>}
      {phase === "failed" && <p role="alert">{t("lab.retry")}</p>}
    </div>
  );
}
