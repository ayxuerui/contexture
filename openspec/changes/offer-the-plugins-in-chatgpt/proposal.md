# Proposal

## Why

ChatGPT now installs plugins from a marketplace in a GitHub repository, and it reads Claude's marketplace format. A workspace admin imports the repository once and ChatGPT syncs it daily; the desktop app and Codex add it with one command. contexture's published marketplace already installs there unchanged. Three things still say otherwise or look wrong:

- The connect page, both plugin READMEs and contexture's README offer ChatGPT members only a store's own zip, which never updates. The README says ChatGPT "has no marketplace on personal plans".
- In ChatGPT's plugin directory the two plugins have no display name or summary, and their descriptions say they are for "Claude".
- The connect page's steps for adding a connector in ChatGPT name menus that OpenAI's documentation no longer describes.

## What Changes

- **Each published plugin also carries a root `plugin.json`**, the manifest ChatGPT reads first, with a display name, a summary and a description that fit ChatGPT. `ctxr plugin build` writes it from the same definition and version as the Claude manifest.
- **The marketplace file stays one file.** ChatGPT reads `.claude-plugin/marketplace.json`; its descriptions stop naming Claude alone.
- **Both connect pages give ChatGPT members the marketplace first**: the workspace import for an admin, the command for the desktop app and Codex, then the connector. The zip stays, for someone who can use neither.
- **The READMEs say the same**, and say that the typed `/contexture:…` commands are Claude's: in ChatGPT a member picks the plugin or a skill with `@`.

## Non-goals

- **Removing the store's ChatGPT zip.** A person on ChatGPT's web app with no workspace admin has no documented way to add a marketplace.
- **A second marketplace file, `.agents/plugins/marketplace.json`.** It adds only a category and install-policy defaults, and would be a second list to keep equal to the first (design D1).
- **Putting a store's connector in the marketplace plugin.** One plugin serves every store, and ChatGPT may mark an imported plugin that declares an MCP server **Desktop only**, which would take it off the web.
- **Listing contexture in OpenAI's public plugin directory.** That needs identity verification and OpenAI's review, and is the owner's decision.
- **Typed commands in ChatGPT.** It exposes a plugin's skills, not a Claude plugin's `commands/`. Copying each command into a second skill would offer every skill twice.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `harness-portability`: the published plugins carry a manifest for ChatGPT as well as Claude's, from one build.
- `remote-access`: the connect pages tell a ChatGPT member how to install from the marketplace.

## Impact

- **Code:** `src/core/plugin/build.ts` and `commands.ts` (one more template per definition), `src/core/plugin/routes.ts` only if a page needs a new value.
- **Templates:** two new manifests under `templates/plugin/`; edits to both connect pages, both plugin READMEs and both Claude manifests' descriptions.
- **Repository:** regenerated `plugins/`, `.claude-plugin/marketplace.json`, `README.md`, `CONTRIBUTING.md`.
- **Members:** nothing to redo in Claude. A ChatGPT member who installs from the marketplace removes the store's uploaded plugin and adds the connector.
- **Stores:** no configuration change. A store's connect page changes when its server runs the new release.
