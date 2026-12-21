import { NextResponse } from "next/server";
import { loadViewer } from "@/lib/app-shell";
import { createClient } from "@/lib/supabase/server";

/**
 * The signed-in person for the site header. Pages are cached and shared between
 * visitors, so the header asks here, once per page load (see lib/viewer-client).
 * Never cached: it is one person's data.
 */
export async function GET() {
  const supabase = await createClient();
  let viewer = null;

  try {
    viewer = await loadViewer(supabase);
  } catch (error) {
    console.error("[viewer] load failed:", error);
  }

  return NextResponse.json(
    { viewer },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
