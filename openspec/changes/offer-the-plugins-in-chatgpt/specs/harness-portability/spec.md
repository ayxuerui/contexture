# Spec Delta

## ADDED Requirements

### Requirement: The published plugins install in ChatGPT from the same marketplace
Each plugin contexture's marketplace lists SHALL carry a root `plugin.json`, which ChatGPT reads, beside the manifest Claude reads, and `ctxr plugin build` SHALL write both from the plugin's one definition. The repository SHALL keep one marketplace file. The committed-plugin test SHALL fail, naming the plugin, when the root manifest is missing or the two disagree on name or version.

#### Scenario: Both manifests come from one build
- **WHEN** `ctxr plugin build` runs outside any store
- **THEN** each plugin it writes holds `plugin.json` and `.claude-plugin/plugin.json` with the same name and the CLI's version

#### Scenario: A manifest left behind fails
- **WHEN** the version changes and a committed root `plugin.json` is not regenerated
- **THEN** the committed-plugin test fails naming that plugin's `plugin.json`

### Requirement: The ChatGPT manifest describes the plugin and ties it to no server
A published plugin's root `plugin.json` SHALL carry a display name, a summary and a description that do not present the plugin as Claude's. The plugin SHALL declare no MCP server, app or hook in either format. The plugin-build test SHALL fail, naming the plugin, when either rule is broken.

#### Scenario: ChatGPT is shown what the plugin is
- **WHEN** a published plugin's root `plugin.json` is read
- **THEN** it carries a display name, a summary and a description, and none of them names Claude

#### Scenario: The plugin stays usable on the web
- **WHEN** a published plugin is built
- **THEN** it carries no `mcp.json`, `.mcp.json` or `.app.json`, so nothing in it ties it to one store's server
