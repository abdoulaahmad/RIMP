# RIMP authoring server (MCP)

Lets your AI assistant make a video interactive with RIMP. The assistant looks at frames of your video, proposes what is clickable and when, and shows you the result. You decide what gets signed.

It is a [Model Context Protocol](https://modelcontextprotocol.io) server that runs on your own machine. It runs no AI model and has no account or API key. Your assistant does the looking; this gives it the tools.

## What you need

- Node 20 or later
- FFmpeg, on your `PATH` or named in the `RIMP_FFMPEG` environment variable
- An assistant that can use MCP servers and read images

## Install

Build the single file from this repository:

```
npm install
npm run build -w @rimp/mcp
```

That writes `packages/mcp/dist/rimp-mcp.mjs`. It can be copied anywhere; it needs nothing beside it.

## Connect it to your assistant

Add it to your assistant's MCP settings as a command. For most hosts that is an entry like this:

```json
{
  "mcpServers": {
    "rimp": {
      "command": "node",
      "args": ["/full/path/to/rimp-mcp.mjs"],
      "env": { "RIMP_TOKEN": "your publisher token, if you will register" }
    }
  }
}
```

With Claude Code: `claude mcp add rimp -- node /full/path/to/rimp-mcp.mjs`

## A session

> **You:** Make `~/Videos/setup-tutorial.mp4` interactive. I publish as example.org.
>
> The assistant opens the video, looks at a frame from each scene, and adds an interaction for each button or link it finds. It previews its own regions and corrects them, then shows you the draft.
>
> **You:** The second link is wrong, it should be https://example.org/pricing. Then sign with `~/keys/example.jwk`, key ID `main-2026`, and export to `~/Videos/out`.
>
> You are shown exactly what will be signed and asked to approve. The files appear in the folder.

## Tools

| Tool | What it does |
| --- | --- |
| `open_video` | Opens a video file, fingerprints it, and reports its scenes |
| `get_frame` | Returns the picture at a time, optionally with a grid for reading off positions |
| `add_interaction`, `update_interaction`, `remove_interaction` | Edit the draft |
| `set_manifest` | Publisher's domain, expiry date, revision |
| `get_draft` | The draft, and what, if anything, is wrong with it |
| `preview` | A frame with the drafted regions drawn on it |
| `open_manifest` | Continue from a manifest, or from a signed envelope as its next revision |
| `create_key` | Make a new key pair; the private key goes to a file, only the public key is returned |
| `sign` | Sign with your private key, read from a file |
| `register` | Publish the envelope and fingerprint to the public registry, or to one you host |
| `export` | Write the manifest, envelope and fingerprint files |

## Where you can publish

| | Registry | What you need first |
| --- | --- | --- |
| **Public** (the default) | `https://rimp-registry.vercel.app` | Its operator must add your domain and public key and give you a token. There is no sign-up form yet |
| **Self-hosted** | The address of a registry you run | You add your own domain and key with the registry's admin command, which also issues your token |

Tell your assistant which one: "publish to the public registry" or "publish to https://registry.mydomain.com". Signing is the same for both, and one signed envelope can be published to both.

A registry only makes your manifest findable. It does not make it trusted: a site that embeds your video decides that, by listing your public key. `export` gives you the entry to send them.

Registering the same video again under a new manifest, instead of as a new revision, leaves two entries a player cannot choose between. To change something already published, open its envelope with `open_manifest` and publish the next revision.

## Your key and your token

- **The private key is given as a file path.** The server reads the file at the moment of signing. Its contents are never returned to the assistant and never appear in an error.
- **The registry token is given as a file path or an environment variable** (`RIMP_TOKEN` by default), never typed into the conversation.
- **Do not paste either into a chat.** If an assistant asks you to, refuse.
- An assistant with its own file-reading tools could open your key file directly. This server cannot prevent that. Keep the key somewhere your assistant has not been given access to, if your host allows such limits.

## You approve what is signed

A signature says you stand behind every label, link and text in the manifest. An assistant can misread a link on screen, or invent one.

- Before signing, the server builds a plain-language summary of everything in the manifest, every link included.
- If your assistant's host supports it, the server asks you directly and signs only if you say yes.
- If the host does not, the server cannot ask. It then relies on the host's own "allow this tool?" prompt, and its result says so. **If your host is set to approve tools automatically, nothing stops the assistant from signing.** Do not auto-approve `sign` or `register`.
- Changing anything after signing discards the signature.

## What it sends, and where

- Nothing leaves your machine except the one registration request, to the registry address you give. That request carries the signed manifest and the fingerprint, not the video.
- **Your assistant sees frames of your video.** Where those go is up to the assistant you chose, not this server.

## Limits

- One video and one draft at a time, held in memory. Export to keep your work; a draft that is not yet valid cannot be saved.
- Opening a video reads every half second of it, so a long video takes a while.
- How accurately an assistant places regions has not been measured. Use `preview`, and check the result in the studio or a player before publishing.
- Fingerprints are made with FFmpeg, and players read video with a browser. The demo's own fingerprint is made this way and recovers in Chrome, Firefox and Safari's engine, but this has not been measured across many videos.
