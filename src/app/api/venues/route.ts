import { connection } from "next/server";
import { jsonError } from "@/lib/server/http";
import { conferences } from "@/lib/server/venues";

export const maxDuration = 60;

export async function GET() {
  // The list depends on today's date, so it is never baked in at build time.
  await connection();
  try {
    return Response.json(await conferences(), { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=21600" } });
  } catch (e) {
    console.error(e);
    return jsonError("The conference list could not be loaded right now. Try again in a minute.", 502);
  }
}
