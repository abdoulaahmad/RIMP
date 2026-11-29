/** The MCP server: the session's operations, offered as tools. */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { ACTION_TYPES, LIMITS } from "@rimp/spec";
import { MediaError } from "./media.ts";
import { Refusal, Session } from "./session.ts";

const INSTRUCTIONS = `Tools for making a video interactive with RIMP: marking what on screen is clickable, and when.

A usual session:
1. open_video. It returns the video's scenes, each with a good moment to look at.
2. get_frame at those moments (grid: true helps you read off positions). Find things a viewer would want to act on: buttons, links, a URL or a command shown on screen.
3. add_interaction for each. A region is fractions of the picture, origin top left: x and y are the top-left corner, w and h the size, all between 0 and 1. The interval is in milliseconds; an interaction is active from startMs up to, not including, endMs. Use the scene's times unless the thing appears or goes within it.
4. preview to see your regions drawn on the frame, and correct them. Do this before telling the person the draft is ready.
5. set_manifest with the publisher's domain. Ask the person for it; do not guess.
6. Show the person the draft (get_draft) and let them decide. Then sign, register and export only when they ask.

Rules that matter:
- Only put a link in an open_url action if that exact URL is visible in the video or the person gave it to you. Never invent or complete one. Links must be https, and players refuse links outside the publisher's own domain unless the embedding site allows them.
- A signature says the publisher stands behind every label, link and text. Never sign or register on your own initiative.
- There are two places to publish: the public registry (register with registry "public", the default) and a registry the publisher runs themselves (give its address). Ask the person which. A publisher must already be known to the registry they choose; if registration is refused, say so rather than trying another.
- The signing key and the registry token are given as file paths or environment variable names. Never ask the person to paste a key or token into the conversation, and never read those files yourself.`;

const region = z.object({
  x: z.number().min(0).max(1).describe("Left edge, as a fraction of the picture's width"),
  y: z.number().min(0).max(1).describe("Top edge, as a fraction of the picture's height"),
  w: z.number().gt(0).max(1).describe("Width, as a fraction of the picture's width"),
  h: z.number().gt(0).max(1).describe("Height, as a fraction of the picture's height"),
});
const action = z.object({
  type: z.enum(ACTION_TYPES).describe("open_url: open a link. copy_text: copy text to the clipboard. show_info: show a title and text. seek: jump to a time in the video."),
  url: z.string().max(LIMITS.urlLength).optional().describe("For open_url. https only, and only a URL seen in the video or given by the person."),
  text: z.string().max(LIMITS.textLength).optional().describe("For copy_text."),
  title: z.string().max(LIMITS.titleLength).optional().describe("For show_info."),
  body: z.string().max(LIMITS.bodyLength).optional().describe("For show_info. Plain text."),
  toMs: z.number().int().min(0).optional().describe("For seek: the time to jump to, in milliseconds."),
});
const ms = z.number().int().min(0);

const text = (value: unknown): CallToolResult => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const image = (jpeg: Buffer, note: string): CallToolResult => ({ content: [{ type: "image", data: jpeg.toString("base64"), mimeType: "image/jpeg" }, { type: "text", text: note }] });

/** Runs a tool. A refusal becomes an error result the assistant can read; anything else is reported without detail. */
async function guarded(work: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await work();
  } catch (e) {
    // Only messages written for this purpose are passed on. An unexpected error could carry anything.
    const message = e instanceof Refusal || e instanceof MediaError ? e.message : "The tool failed unexpectedly.";
    return { content: [{ type: "text", text: message }], isError: true };
  }
}

export function createServer(session: Session = new Session(), fetcher: typeof fetch = fetch): McpServer {
  const server = new McpServer({ name: "rimp-authoring", version: "0.1.0" }, { instructions: INSTRUCTIONS });
  const readOnly = { readOnlyHint: true, openWorldHint: false };
  const edits = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

  server.registerTool(
    "open_video",
    {
      title: "Open a video",
      description: "Opens a video file on this machine and fingerprints it. Returns its size, length and scenes; each scene has lookAtMs, a good moment to look at with get_frame. Slow for long videos: it reads every half second of the video.",
      inputSchema: { path: z.string().describe("Path to the video file") },
      annotations: readOnly,
    },
    ({ path }) => guarded(async () => text(await session.openVideo(path))),
  );

  server.registerTool(
    "get_frame",
    {
      title: "Look at a frame",
      description: "Returns the picture at a time in the video, as an image. With grid, thin white lines mark every tenth of the width and height and red lines the middle, so positions can be read off as fractions.",
      inputSchema: { timeMs: ms.describe("Time in the video, in milliseconds"), grid: z.boolean().optional(), maxSide: z.number().int().min(256).max(2048).optional().describe("Longer side of the image in pixels; default 1024") },
      annotations: readOnly,
    },
    ({ timeMs, grid, maxSide }) => guarded(async () => image(await session.frame(timeMs, { ...(grid ? { grid } : {}), ...(maxSide ? { maxSide } : {}) }), `The frame at ${timeMs} ms${grid ? ", with a grid every 10%" : ""}.`)),
  );

  server.registerTool(
    "add_interaction",
    {
      title: "Add an interaction",
      description: "Adds something clickable to the draft: where it is, when, what it is called and what it does. Returns its ID and anything now wrong with the draft.",
      inputSchema: {
        label: z.string().min(1).max(LIMITS.labelLength).describe("What the viewer sees and hears, for example the button's own text"),
        startMs: ms.describe("When it becomes active"),
        endMs: ms.describe("When it stops being active (not included)"),
        region,
        action,
        id: z.string().max(LIMITS.idLength).optional().describe("Optional; made from the label if left out"),
      },
      annotations: edits,
    },
    (input) =>
      guarded(async () => {
        const id = session.add(input);
        return text({ id, problem: session.problem() });
      }),
  );

  server.registerTool(
    "update_interaction",
    {
      title: "Change an interaction",
      description: "Changes any part of an interaction; what is left out stays as it is. Changing anything discards an earlier signature.",
      inputSchema: { id: z.string(), label: z.string().min(1).max(LIMITS.labelLength).optional(), startMs: ms.optional(), endMs: ms.optional(), region: region.optional(), action: action.optional(), newId: z.string().max(LIMITS.idLength).optional() },
      annotations: edits,
    },
    ({ id, newId, ...rest }) => guarded(async () => text({ id: session.update(id, { ...rest, ...(newId === undefined ? {} : { id: newId }) }), problem: session.problem() })),
  );

  server.registerTool(
    "remove_interaction",
    { title: "Remove an interaction", description: "Removes an interaction from the draft.", inputSchema: { id: z.string() }, annotations: { ...edits, destructiveHint: true } },
    ({ id }) =>
      guarded(async () => {
        session.remove(id);
        return text({ removed: id, problem: session.problem() });
      }),
  );

  server.registerTool(
    "set_manifest",
    {
      title: "Set the manifest's settings",
      description: "Sets who publishes the manifest, when it expires, and its revision. The publisher is a domain name the person signs as; ask them for it.",
      inputSchema: {
        publisher: z.string().max(LIMITS.publisherLength).optional().describe("The publisher's domain, for example example.org"),
        expires: z.string().optional().describe("The last day players should show these interactions, as YYYY-MM-DD"),
        revision: z.number().int().min(1).max(LIMITS.maxRevision).optional(),
      },
      annotations: edits,
    },
    (input) =>
      guarded(async () => {
        session.settings(input);
        return text({ problem: session.problem() });
      }),
  );

  server.registerTool(
    "get_draft",
    { title: "Read the draft", description: "Returns the draft as it stands, with `problem` saying what, if anything, stops it being a valid manifest.", inputSchema: {}, annotations: readOnly },
    () => guarded(async () => text(session.state())),
  );

  server.registerTool(
    "preview",
    {
      title: "See the regions on a frame",
      description: "Returns the frame at a time with the regions active at that time outlined, and a list saying which colour is which. Use it to check that each region sits on the thing it is for.",
      inputSchema: { timeMs: ms, all: z.boolean().optional().describe("Outline every region, not only those active at this time") },
      annotations: readOnly,
    },
    ({ timeMs, all }) =>
      guarded(async () => {
        const { image: jpeg, legend } = await session.preview(timeMs, all ?? false);
        return image(jpeg, legend.length ? legend.join("\n") : "No interaction is active at this time.");
      }),
  );

  server.registerTool(
    "open_manifest",
    {
      title: "Continue from a manifest or envelope",
      description: "Replaces the draft with the contents of a manifest file (.rimp.json) or a signed envelope (.rimp.jws). From an envelope, the draft becomes the next revision of the same media.",
      inputSchema: { path: z.string() },
      annotations: edits,
    },
    ({ path }) => guarded(async () => text(await session.openManifest(path))),
  );

  server.registerTool(
    "sign",
    {
      title: "Sign the manifest",
      description:
        "Signs the draft with the publisher's private key, binding it to the video's fingerprint. Only on the person's explicit request. Give the path to the key file; never its contents. Returns a summary of exactly what was signed, which you must show the person.",
      inputSchema: { keyFile: z.string().describe("Path to an Ed25519 private key in JWK form"), kid: z.string().describe("The key's ID, as the registry and embedding sites know it") },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ keyFile, kid }) =>
      guarded(async () => {
        // Where the host can put a question to the person, the server asks them itself.
        const canAsk = server.server.getClientCapabilities()?.elicitation !== undefined;
        const approve = canAsk
          ? async (summary: string): Promise<boolean | null> => {
              try {
                const answer = await server.server.elicitInput({
                  mode: "form",
                  message: `Sign this manifest? A signature says you stand behind every label, link and text in it.\n\n${summary}`,
                  requestedSchema: { type: "object", properties: { sign: { type: "boolean", title: "Sign it", description: "Sign exactly what is listed above" } }, required: ["sign"] },
                });
                return answer.action === "accept" && answer.content?.sign === true;
              } catch {
                return null;
              }
            }
          : undefined;
        const result = await session.sign(keyFile, kid, approve);
        return text(
          `Signed.${result.asked ? " The person approved it when asked." : " The person was not asked by this server; approval rested on the host's own prompt."}\n\nWhat was signed:\n${result.summary}\n\nPublic key: ${result.publicKey}`,
        );
      }),
  );

  server.registerTool(
    "register",
    {
      title: "Register with a registry",
      description:
        'Publishes the signed envelope and the fingerprint to a registry, so players can find this manifest from the video alone. Two choices: "public", the project\'s public registry, or the address of a registry the publisher hosts. Only on the person\'s explicit request, and to the registry they named. The token is read from a file or from an environment variable of the server; never put it in the conversation.',
      inputSchema: {
        registry: z.string().optional().describe('"public" (the default) for the public registry, or the address of a self-hosted one, for example https://registry.example'),
        tokenFile: z.string().optional().describe("Path to a file holding the publisher token"),
        tokenEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).optional().describe("Name of an environment variable holding it; default RIMP_TOKEN"),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    ({ registry, tokenFile, tokenEnv }) => guarded(async () => text(await session.register(registry ?? "public", { file: tokenFile, env: tokenEnv }, fetcher))),
  );

  server.registerTool(
    "create_key",
    {
      title: "Make a signing key",
      description:
        "Makes a new Ed25519 key pair for a publisher who has none. The private key is written to the path given, readable only by its owner, and is never returned; the public key is returned. An existing file is never overwritten. Tell the person to back the file up and keep it private, and that a registry and any site embedding their videos must be given the public key before the key is of use.",
      inputSchema: { path: z.string().describe("Where to write the private key, for example ~/keys/mydomain.jwk written out in full") },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ path }) =>
      guarded(async () => {
        const made = await session.createKey(path);
        return text(`A new private key was written to ${made.file}. Its public key is ${made.publicKey}`);
      }),
  );

  server.registerTool(
    "export",
    {
      title: "Write the files",
      description: "Writes the manifest and the fingerprint, and the envelope if signed, into a folder. Returns the paths and, once signed, the trust policy entry an embedding site needs.",
      inputSchema: { dir: z.string().describe("Folder to write into"), overwrite: z.boolean().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ dir, overwrite }) => guarded(async () => text(await session.export(dir, overwrite ?? false))),
  );

  return server;
}
