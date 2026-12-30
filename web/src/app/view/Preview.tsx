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
  const picker = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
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
    setFiles([]);
    setValue(next);
    setError("");
  }

  async function confirm() {
    if (loading) return;
    if (files.length) {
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
        dismiss();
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
            <input autoComplete="off" className={INPUT_INNER} onChange={(e) => choose(e.target.value)} value={value} />
          </span>
        </label>
        <input
          hidden
          multiple
          type="file"
          ref={picker}
          onChange={(event) => {
            const selected = Array.from(event.currentTarget.files ?? []);
            if (!selected.length) return;
            setFiles(selected);
            setValue("");
            setError("");
            event.currentTarget.value = "";
          }}
        />
        <Button onClick={() => picker.current?.click()} size="sm" type="button" variant="outline">
          {t("firmware.chooseFiles")}
        </Button>
        {files.length > 0 && <p className="break-all text-sm">{files.map(f => f.name).join(", ")}</p>}
        <p className="text-muted-foreground text-sm">{t("preview.description")}</p>
        {error && <p className="text-destructive-foreground text-sm" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button onClick={dismiss} type="button" variant="ghost">{t("preview.cancel")}</Button>
          <Button disabled={loading} type="submit">{t("preview.confirm")}</Button>
        </div>
      </form>
    </dialog>
  );
}
