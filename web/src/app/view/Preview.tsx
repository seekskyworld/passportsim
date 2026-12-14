// Links and drops can suggest a play. Only a confirmed choice may replace the running firmware.
import { useEffect, useRef, useState } from "react";
import { Button } from "../../ui/button";
import { dropFromFiles } from "../drop";
import { parsePlayRef, PLAY_HOST } from "../play";
import { INPUT_INNER, INPUT_SHELL } from "./controls";
import { playRefFaultText } from "./Firmware";
import { usePage, useStore, useT } from "./hooks";

export function droppedPlay(transfer: DataTransfer | null): string | null {
  if (!transfer || transfer.files?.length || transfer.types?.includes("Files")) return null;
  const uri = transfer.getData("text/uri-list").split(/\r?\n/).find((line) => line && !line.startsWith("#"));
  const text = (uri || transfer.getData("text/plain")).trim();
  if (!/^https:\/\//i.test(text)) return null;
  const ref = parsePlayRef(text);
  return ref.ok ? String(ref.id) : null;
}

async function keyCheckFile(name: string): Promise<File> {
  const response = await fetch(new URL(name, document.baseURI), {
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok || response.headers.get("content-type")?.includes("text/html")) throw new Error(name);
  return new File([await response.blob()], name);
}

export function Preview() {
  const page = usePage();
  const initial = useStore(page.preview);
  return initial === null ? null : <PreviewDialog initial={initial} />;
}

function PreviewDialog({ initial }: { readonly initial: string }) {
  const page = usePage();
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(initial);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const loading = useStore(page.loader.store).state === "loading";

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  function dismiss() {
    const url = new URL(window.location.href);
    if (url.searchParams.has("install")) {
      url.searchParams.delete("install");
      window.history.replaceState(window.history.state, "", url);
    }
    page.preview.set(null);
  }

  function choose(next: string) {
    setValue(next);
    setError("");
  }

  async function confirm() {
    if (loading || reading) return;
    if (value.trim() === "key-check") {
      setReading(true);
      let files: File[];
      try {
        files = await Promise.all(["key-check.bin", "key-check.elf"].map(keyCheckFile));
      } catch {
        setReading(false);
        setError(t("preview.missing"));
        return;
      }
      dismiss();
      await page.loader.offer(dropFromFiles(files));
      return;
    }
    const play = parsePlayRef(value);
    if (!play.ok) {
      setError(playRefFaultText(t, play.fault));
      return;
    }
    dismiss();
    await page.actions.loadPlay(String(play.id));
  }

  return (
    <dialog
      aria-labelledby="preview-title"
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl border bg-popover p-5 text-popover-foreground shadow-lg backdrop:bg-black/40"
      data-preview=""
      onCancel={(event) => {
        event.preventDefault();
        if (!reading) dismiss();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      ref={dialog}
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void confirm();
        }}
      >
        <h2 className="font-semibold text-lg" id="preview-title">{t("preview.title")}</h2>
        <label className="flex flex-col gap-1 text-sm">
          {t("preview.label", { host: PLAY_HOST })}
          <span className={INPUT_SHELL}>
            <input autoComplete="off" className={INPUT_INNER} disabled={reading} onChange={(e) => choose(e.target.value)} value={value} />
          </span>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button data-choice="72" disabled={reading} onClick={() => choose("72")} size="sm" type="button" variant="outline">{t("preview.xiaozhi")}</Button>
          <Button disabled={reading} onClick={() => choose("846")} size="sm" type="button" variant="outline">{t("preview.timer")}</Button>
          <Button disabled={reading} onClick={() => choose("key-check")} size="sm" type="button" variant="outline">{t("preview.keys")}</Button>
        </div>
        <p className="text-muted-foreground text-sm">{t("preview.description")}</p>
        {error && <p className="text-destructive-foreground text-sm" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button disabled={reading} onClick={dismiss} type="button" variant="ghost">{t("preview.cancel")}</Button>
          <Button disabled={loading || reading} type="submit">{reading ? t("loader.reading") : t("preview.confirm")}</Button>
        </div>
      </form>
    </dialog>
  );
}
