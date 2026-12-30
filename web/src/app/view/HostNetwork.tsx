import { useEffect, useRef, useState } from "react";
import { WifiIcon } from "lucide-react";
import type { WifiApResult } from "../../gen/commands/wifi_ap";
import { uplink } from "../../hostNetwork";
import { Button } from "../../ui/button";
import { startCloud } from "../uplink";
import { usePage, useStore, useT } from "./hooks";

type Route = { ip: string; device: string };

// The firmware's SoftAP and DHCP live in the guest. The real connection leaves
// through the local server's default route, without reading a Wi-Fi password.
export function HostNetwork({ generation }: { generation: number }) {
  const page = usePage();
  const t = useT();
  const cell = useStore(page.cell);
  const provisioned = useRef(false);
  const cloud = useStore(page.cloud);
  const wifi = cell?.wifi;
  const [phase, setPhase] = useState<"idle" | "busy" | "sent" | "failed" | "unreachable">("idle");
  const [route, setRoute] = useState<Route | null>(null);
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

  const current = () => generation === page.generation.get()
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
    await client.call("net_http", { op: "bridge", ...uplink });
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
    const ap = { ssid: "PassportSim-Lab", bssid: "02:00:00:72:00:01" };
    // A repeated setup needs a fresh AP edge for the virtual phone.
    if (radio?.portal) {
      provisioned.current = true;
      const list = await client.call("wifi_ap", {});
      if (current() && (list.json as WifiApResult | null)?.aps?.some(a => a.ssid === ap.ssid && a.bssid === ap.bssid)) {
        await client.call("wifi_ap", { ...ap, remove: true });
      }
    }
    if (!current()) throw Error("device changed");
    await client.call("wifi_ap", { ...ap, rssi: -43, channel: 1, auth: "open" });
  };
  // Permission can precede firmware setup. Trigger the virtual phone once
  // when a compatible portal appears, independently of firmware identity.
  useEffect(() => {
    if (!wifi?.portal || !on) provisioned.current = false;
    if (!on || busy || !wifi?.portal || wifi.ip || provisioned.current) return;
    void setup().catch(() => setPhase("failed"));
  }, [on, busy, wifi?.portal, wifi?.ip, generation]);

  if (!generation || !cell?.rail || (!wifi?.portal && (!wifi || cloud === "unavailable"))) return null;

  const connect = async (online: boolean) => {
    if (busy || !current()) return;
    if (online && !disconnect && !page.ctx.confirm(t("lab.consent"))) return;
    setPhase("busy");

    try {
      if (disconnect) {
        await enable(false);
        setPhase("idle");
        return;
      }
      if (online) {
        const res = await fetch("/v1/network", {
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
  return (
    <div data-host-network="ipv4" className="flex max-w-full flex-col items-center gap-1.5 text-center text-sm">
      <div className="flex flex-wrap items-center justify-center gap-2">
        {cloud !== "unavailable" && (
          <Button data-action="wifi-cloud" disabled={busy || (!disconnect && !!wifi?.attached)} size="sm"
            variant={on ? "outline" : "default"} onClick={() => void connect(true)}>
            <WifiIcon className="size-4" aria-hidden="true" />
            {t(busy ? "lab.pending" : disconnect ? "lab.disconnect" : "lab.cloud")}
          </Button>
        )}
        {wifi?.portal && !on && !wifi?.ip && (
          <Button data-action="wifi-lab" disabled={busy || !!wifi?.attached}
            size="sm" variant="outline" onClick={() => void connect(false)}>{t("lab.connect")}</Button>
        )}
      </div>
      <div role="status" className="text-xs text-muted-foreground">
        {on && route ? (
          <>
            <div data-host-route="">{t("lab.route", { address: route.ip, device: route.device })}</div>
            <div>{!wifi?.ip && t("lab.online")}</div>
          </>
        ) : <div>{t(wifi?.portal ? "lab.hint" : "lab.site")}</div>}
        {wifi?.ip && <div data-guest-ip={wifi.ip}>{t("lab.guest", { ip: wifi.ip })}</div>}
        {on && wifi?.ready && <div data-host-traffic="">{t("lab.traffic", { rx: wifi.rx, tx: wifi.tx })}</div>}
        {!wifi?.ip && phase === "sent" && wifi?.portal && <div>{t("lab.sent")}</div>}
      </div>
      {(phase === "unreachable" || cloud === "lost") && <p role="alert">{t("lab.unavailable")}</p>}
      {phase === "failed" && <p role="alert">{t("lab.retry")}</p>}
    </div>
  );
}
