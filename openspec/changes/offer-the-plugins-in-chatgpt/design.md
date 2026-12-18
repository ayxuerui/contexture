# Design

## Context

`publish-one-contexture-plugin` gave Claude a marketplace plugin and kept ChatGPT on a per-store zip, because ChatGPT then had no marketplace a member could use. OpenAI has since added one. Checked on 2026-12-16:

**From OpenAI's documentation** ([import and sync](https://learn.chatgpt.com/docs/enterprise/plugin-management), [package your plugin](https://developers.openai.com/plugins/build/plugins)):

- A workspace admin imports a GitHub repository under **Admin** > **Plugins** > **Add** > **Import marketplace**. It syncs daily, and **Sync now** asks for it at once.
- An import accepts `.agents/plugins/marketplace.json` or `.claude-plugin/marketplace.json`. An entry may be a Claude plugin or a root-`plugin.json` package ("Agent Plugins 1.0").
- The desktop app reads the same two files. `codex plugin marketplace add owner/repo` adds a repository.
- An imported plugin that declares an MCP server may be labelled **Desktop only**, even for a remote HTTPS server.
- A custom connector is added at `chatgpt.com/plugins`: the plus button, then **Add custom MCP server**.

**By running codex-cli 0.178.0** with an empty `CODEX_HOME`:

| Tried | Result |
| --- | --- |
| `marketplace add ayxuerui/contexture`, then `plugin add contexture@contexture` | Installs 0.47.0 as published |
| The skills it exposes | All 15 in `contexture`, 1 in `contexture-second-opinion`; no `commands/` |
| The directory entry as published | No display name or summary; description says "from Claude" |
| A root `plugin.json` added, marketplace file unchanged | Display name, summary and description come from it |
| `.agents/plugins/marketplace.json` added as well | It is read in place of the Claude one; the entry gains only a category |
| `marketplace upgrade` after a version bump | The installed plugin moves to the new version |
| `marketplace upgrade` after a skill edit with no version bump | The installed copy changes too |
| `claude plugin validate` (2.1.322) with the root `plugin.json` present | Passes |

**Not checked:** a workspace import, which needs a ChatGPT workspace admin. The documentation covers it; task 4.2 tries it.

## Goals / Non-Goals

**Goals:** a ChatGPT member installs contexture's skills from the marketplace and gets later releases without downloading anything; one build and one list of plugins for both apps.

**Non-Goals:** see the proposal.

## Decisions

### D1: A second manifest in each plugin, not a second marketplace

Each plugin directory gains a root `plugin.json` in the format `templates/plugin/chatgpt-plugin.json` already uses for the store's zip. The marketplace file stays `.claude-plugin/marketplace.json`.

- *Change only the documentation.* The strongest alternative, since installing already works. Rejected because a ChatGPT member would choose from entries with no display name or summary, and the fix is one small generated file per plugin.
- *Add `.agents/plugins/marketplace.json`.* It is OpenAI's native name, and the documentation calls the Claude file "legacy-compatible" for the desktop app. Rejected for now: it is a second list that must match the first, for one category label. If OpenAI drops the Claude file, adding the native one is a small change that moves no plugin.
- *A separate plugin directory for ChatGPT.* Rejected: it would commit every skill twice.

### D2: One version, and what it means in each app

Both manifests carry the CLI's version, from the same build, so they cannot disagree. Claude installs a new copy only when the version changes. Codex also refreshed its installed copy after a skill edit with no version change, so a ChatGPT member can receive a skill merged after the last release. That needs no new mechanism: the skills already say to skip a step whose tool the connector does not offer. The READMEs stop promising "not between releases" for ChatGPT.

### D3: The plugin stays free of a connector

The marketplace plugin serves every store, so it can name no store's server, and leaving the server out avoids the **Desktop only** label. A ChatGPT member adds the connector separately, as a Claude member does.

### D4: The connect page orders ChatGPT's routes by who can use them

1. A workspace admin imports the marketplace once for everyone.
2. Someone with the desktop app or Codex runs `codex plugin marketplace add ayxuerui/contexture`, then installs the plugin.
3. Anyone else downloads the zip.

Routes 1 and 2 also need the connector; the zip brings its own. The page says to use one route only, since two copies offer each skill twice.

### D5: Text that both apps show names neither

The marketplace entries and plugin READMEs are read in both apps, so they say "your app", and name Claude or ChatGPT only for a step that belongs to one. The skills need no edit: their only mentions of Claude are the second opinion's critics.

## Risks / Trade-offs

- **A workspace import treats our files differently from Codex** → Task 4.2 tries one before the release is announced. The zip still works if it fails.
- **OpenAI changes its menus** → The steps live in two templates and the README.
- **A member keeps both the zip and the marketplace plugin** → The page tells them to remove the uploaded one.
- **A daily import also brings in any plugin contexture adds later** → This is OpenAI's documented default; the README tells admins.

## Migration Plan

Ships in a normal release. Existing installs in either app keep working. To roll back, remove the root manifests and restore the pages in a later release: ChatGPT falls back to the Claude manifest, as it does today.

## Open Questions

None that block the work.
