import { Button } from "../../ui/button";
import { usePage, useStore, useT } from "./hooks";

export function MicButton({ activeOnly = false }: { activeOnly?: boolean }) {
  const page = usePage();
  const t = useT();
  const mic = page.mic;
  const state = useStore(mic.state);
  const available = useStore(mic.available);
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
      {state === "failed" && <span role="alert">{t("mic.failed")}</span>}
    </>
  );
}
