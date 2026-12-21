"use client";

import type { ReactNode } from "react";
import { useViewer } from "@/lib/viewer-client";

/**
 * Shows `signedIn` to a signed-in visitor and `guest` to everyone else. Both
 * are rendered on the server and the choice is made in the browser, so a page
 * that only differs by this can still be cached and served to every visitor.
 * Until the viewer is known the guest version shows: that is what crawlers and
 * most visitors get, and a signed-in person sees it swap once their session is
 * read.
 */
export default function ViewerSwitch({
  guest,
  signedIn,
}: {
  guest: ReactNode;
  signedIn: ReactNode;
}) {
  const { status } = useViewer();
  return <>{status === "signed-in" ? signedIn : guest}</>;
}
