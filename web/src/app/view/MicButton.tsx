import { Button } from "../../ui/button";
import { usePage, useStore, useT } from "./hooks";

export function MicButton({ activeOnly = false }: { activeOnly?: boolean }) {
  const page = usePage();
  const t = useT();
  const mic = page.mic;
  const state = useStore(mic.state);
  const available = useStore(mic.available);
  const refusal = useStore(mic.refusal);
  const active = state === "on" || state === "asking";
  if (activeOnly && !active) return null;
  return (
    <>
      <Button data-action={activeOnly ? "mic-stop" : "mic-toggle"} size="sm" variant="outline"
        disabled={!available && !active} aria-pressed={active} onClick={() => {
          if (active) mic.stop();
          else if (page.ctx.confirm(t("mic.consent"))) void mic.start();
        }}>
        {t(active ? "mic.stop" : "mic.start")}
      </Button>
      {state === "failed" && <span role="alert">{t(
        refusal === "permission-denied" ? "mic.denied" :
        refusal === "device-busy" || refusal === "no-device" ? "mic.device" : "mic.failed"
      )}</span>}
      {!activeOnly && state === "on" && <MicMeter />}
    </>
  );
}

function MicMeter() {
  const t = useT();
  const signal = useStore(usePage().mic.signal);
  const peak = signal?.peak ?? 0;
  const input = signal?.input;
  const level = Math.max(-60, Math.round(20 * Math.log10(peak || 0.000001)));
  const label = !signal ? t("mic.waiting")
    : level <= -60 ? t("mic.quiet")
    : !input?.enabled ? t("mic.closed")
    : signal.receiving ? t("mic.receiving", { rate: input.rate })
    : t("mic.pending");
  return (
    <div data-mic-signal="" className="flex w-full flex-wrap items-center gap-2 text-xs">
      <span>{t("mic.input")}</span>
      <meter aria-label={t("mic.input")} data-mic-level="" className="audio-meter h-2 w-24"
        min={-60} max={0} value={level} />
      <span data-mic-status="" data-receiving={signal?.receiving ?? false}>{label}</span>
    </div>
  );
}
