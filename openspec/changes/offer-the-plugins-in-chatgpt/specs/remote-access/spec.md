# Spec Delta

## ADDED Requirements

### Requirement: The connect pages tell a ChatGPT member how to install from the marketplace
The connect pages of `ctxr serve` and `ctxr second-opinion serve` SHALL each tell a ChatGPT member how to install the plugin the page names from contexture's marketplace: as a workspace admin's import, and as a command for the desktop app and Codex. Each SHALL say that this route needs the connector added separately. The connect-page tests read both pages.

#### Scenario: A store member reads the ChatGPT routes
- **WHEN** a reader with a verified identity requests a store's `/plugin/`
- **THEN** the page gives the marketplace's repository address for a workspace import, the command that adds it, the `contexture` plugin's name and the connector's address

#### Scenario: A second-opinion member is pointed at the small plugin
- **WHEN** a member who may only ask for a second opinion requests `/plugin/`, on a store's server or on the second-opinion server
- **THEN** the ChatGPT steps name the `contexture-second-opinion` plugin, and do not tell the member to install `contexture`

### Requirement: The ChatGPT archive is the connect page's last route
Each connect page SHALL offer the ChatGPT archive after the marketplace routes, for someone who can use neither, and SHALL say to keep only one copy of the plugin. The connect-page tests read both pages.

#### Scenario: The archive follows the marketplace
- **WHEN** either page is read
- **THEN** the link to the ChatGPT archive comes after the marketplace steps and says whom it is for

#### Scenario: The page warns against two copies
- **WHEN** either page is read
- **THEN** it says to remove an uploaded ChatGPT plugin after installing from the marketplace
