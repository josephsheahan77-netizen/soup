// Next Show: read band names from a photo (a playlist screenshot or a concert / festival poster).
//
// Runs as a Supabase Edge Function. The page sends a photo; this function asks Claude
// (Anthropic's AI) to list the artists it shows, and sends the names back. Nothing is saved:
// the photo is read and forgotten. The Anthropic API key stays here on the server
// (the ANTHROPIC_API_KEY secret, the same one the soup-board reader uses).

import Anthropic from "npm:@anthropic-ai/sdk@1.3.0";
import { betaZodOutputFormat } from "npm:@anthropic-ai/sdk@1.3.0/helpers/beta/zod";
import { z } from "npm:zod@4.6.7";

// Only soupsandtunes.com (and local testing) may use this function.
const ALLOWED_ORIGINS = [
  "https://soupsandtunes.com",
  "https://www.soupsandtunes.com",
  "https://josephsheahan77-netizen.github.io",
  "http://localhost:8000",
  "http://localhost:8766",
];

const MAX_IMAGE_CHARS = 2_500_000; // ~1.8 MB photo; the page shrinks photos well below this
const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

const Photo = z.object({
  kind: z.enum(["playlist", "poster", "other"]).describe(
    "playlist: a music app screen listing songs or artists. poster: a concert, tour or festival poster or lineup. other: anything else.",
  ),
  artists: z.array(z.string()).describe(
    "Every performing artist or band shown, each once, as written, most prominent first. At most 80.",
  ),
  event: z.string().describe("For a poster: the festival or event name. Empty otherwise."),
  when: z.string().describe("For a poster: the dates as written. Empty otherwise."),
  where: z.string().describe("For a poster: the place as written. Empty otherwise."),
});

const SYSTEM = `You read photos people take to find bands to follow: screenshots of music playlists (Spotify, Apple Music, YouTube and others) and concert, tour or festival posters.
List only artists actually shown in the photo. Never guess or add artists who aren't there.
- Playlists: list the artist of each song. For songs with several artists, list each one. Leave out song titles, album names, and the app's own labels.
- Posters: list every act on the bill, headliners first. Leave out sponsors, venues, ticket sellers, food vendors, and words like "and more" or "special guests".
- Write names as printed, but in normal capitalization (fix ALL CAPS), and keep "The" if it's part of the name.
- If the photo isn't a playlist or poster, or nothing can be read, set kind to "other" and return an empty list.`;

const client = new Anthropic(); // reads ANTHROPIC_API_KEY from the function's secrets

function cors(origin: string | null): Record<string, string> {
  const allowed = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Headers": "apikey, authorization, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function reply(status: number, body: unknown, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(origin), "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return reply(405, { error: "Use POST." }, origin);
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) {
    return reply(403, { error: "This photo reader only works from Next Show." }, origin);
  }

  let image: string, mediaType: string;
  try {
    const body = await req.json();
    image = String(body.image ?? "");
    mediaType = String(body.media_type ?? "image/jpeg");
  } catch {
    return reply(400, { error: "Send the photo as JSON." }, origin);
  }
  if (!image) return reply(400, { error: "No photo was sent." }, origin);
  if (image.length > MAX_IMAGE_CHARS) return reply(413, { error: "That photo is too large." }, origin);
  if (!(MEDIA_TYPES as readonly string[]).includes(mediaType)) {
    return reply(415, { error: "Send a JPEG, PNG or WebP photo." }, origin);
  }

  try {
    const response = await client.beta.messages.parse({
      model: "claude-opus-5-6",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "low", format: betaZodOutputFormat(Photo) },
      messages: [{
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: mediaType as typeof MEDIA_TYPES[number], data: image },
          },
          { type: "text", text: "Which artists does this photo show?" },
        ],
      }],
    });

    if (response.stop_reason === "refusal") {
      return reply(422, { error: "Couldn't read that photo. Try searching for the bands instead." }, origin);
    }
    const out = response.parsed_output; // empty if the answer didn't fit the format; asking again usually works
    if (!out) return reply(502, { error: "Couldn't read that photo. Try again, or search for the bands." }, origin);

    const seen = new Set<string>();
    const artists = out.artists.map((a) => a.trim().slice(0, 80)).filter((a) => {
      const k = a.toLowerCase();
      if (!a || seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 80);
    return reply(200, {
      kind: out.kind,
      artists,
      event: out.event.trim().slice(0, 100),
      when: out.when.trim().slice(0, 60),
      where: out.where.trim().slice(0, 80),
    }, origin);
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      console.error("Anthropic key missing or invalid");
      return reply(500, { error: "The photo reader isn't set up yet." }, origin);
    } else if (error instanceof Anthropic.RateLimitError) {
      return reply(429, { error: "Lots of photos right now. Try again in a minute." }, origin);
    } else if (error instanceof Anthropic.APIError) {
      console.error(`Anthropic API error ${error.status}: ${error.message}`);
      return reply(502, { error: "Couldn't read that photo. Try again, or search for the bands." }, origin);
    }
    console.error(error); // includes an answer that couldn't be read as the list format
    return reply(500, { error: "Something went wrong reading the photo." }, origin);
  }
});
