"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { apiFetch } from "@/lib/api-client";

export type DemoProfilesState = { total: number; hidden: number } | null;

type Labels = {
  hint: string;
  shown: string;
  hidden: string;
  partly: string;
  none: string;
  unavailable: string;
  hide: string;
  show: string;
  error: string;
};

/**
 * One switch for all demo profiles: hidden, they and their projects leave
 * every public list and page; shown, they come back. The state is read on the
 * server, so after a switch the page refreshes to the real one.
 */
export default function AdminDemoProfilesToggle({
  state,
  labels,
}: {
  state: DemoProfilesState;
  labels: Labels;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!state) {
    return <p className="text-sm app-muted">{labels.unavailable}</p>;
  }

  if (state.total === 0) {
    return <p className="text-sm app-muted">{labels.none}</p>;
  }

  // Hidden only when the switch hid them all; anything less offers to hide
  // the rest, so one click always reaches a clean state.
  const allHidden = state.hidden >= state.total;
  const status = allHidden
    ? labels.hidden
    : state.hidden > 0
      ? labels.partly
      : labels.shown;

  async function toggle() {
    setPending(true);
    setError(null);
    const result = await apiFetch("/api/admin/demo-profiles", {
      method: "POST",
      body: { hidden: !allHidden },
    });
    setPending(false);

    if (!result.ok) {
      setError(result.error || labels.error);
      return;
    }

    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm font-medium text-[color:var(--foreground)]">
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${allHidden ? "bg-[color:var(--muted-foreground)]" : "bg-emerald-500"}`}
          />
          {status
            .replace("{count}", String(state.total))
            .replace("{hidden}", String(state.hidden))}
        </p>
        <p className="mt-1 max-w-xl text-sm app-muted">{labels.hint}</p>
        {error ? (
          <p role="alert" className="mt-2 text-sm text-rose-600 dark:text-rose-300">
            {error}
          </p>
        ) : null}
      </div>
      <Button
        size="sm"
        variant={allHidden ? "primary" : "secondary"}
        disabled={pending}
        onClick={() => void toggle()}
      >
        {allHidden ? labels.show : labels.hide}
      </Button>
    </div>
  );
}
