# SolarWinds Service Desk for Windows

The plugin and companion source candidate **3.4.6** bundles the published **swsd-mcp 3.6.0** runtime. The runtime exposes 148 tools, including incident attachment reads, requester-aware incident queries, and ticket workflow tools. Ten MCP Apps widgets provide incident, knowledge, comments, audit, catalog, custom-field, SLA, statistics, and change-calendar views in compatible hosts.

The source catalog includes an unreleased attachment delete tool. The companion shows it when the active server registers it.

## First use or upgrade

1. Install or update SolarWinds Service Desk from your organization's plugin directory.
2. Start a new local Work or Codex chat and ask **Set up SolarWinds Service Desk on this computer.** This opens the companion app from the updated plugin package.
3. Choose **Install tools** for first use, or **Repair** to install the bundled runtime and refresh the companion app, launcher, assets, and Start menu shortcut.
4. Choose your region and enter your personal JSON Web Token privately in the masked field only if no token is saved. Select **Test** to verify and save it. With an existing saved token, Test reuses it. Never paste a token into chat.
5. Choose a **Profile** on Home or Tools. Selection saves immediately; Agent is the default for a new setup.
6. Fully quit and reopen the AI desktop app, then start a new chat and ask **Check my SolarWinds connection.** Verify the server version and selected profile with `swsd_get_server_info`.

An npm global installation alone does not install this plugin's launcher or companion app. Plugin updates are delivered by the marketplace; existing chats may retain an older running server until restarted.

## Home and Tools

Reopen **SWSD Setup** from the Windows Start menu. If setup is already open, Windows restores the existing window. If the local setup files are missing, the shortcut opens the plugin's copy so you can choose **Install tools** or **Repair**.

- **Home** shows connection and runtime status, region, profile, Appearance, updates, diagnostics, and repair.
- **Tools** provides a searchable tool guide with Read, Edit, and Delete badges, profile availability, and example prompts.
- **Custom profiles** let you select tools, name a profile, and choose **Save profile**. Imports open as drafts and require a unique name. **Export JSON** shares the current editor selection, including unsaved changes.
- **Appearance** offers Match Windows, Light, Dark, and named themes such as Dracula, Catppuccin, Nord, and Tokyo Night.
- **What's new** displays release notes offline. Report a bug and Request a feature open prefilled issue forms for your review.

| Profile | Tools available |
| --- | --- |
| Triage | Incident review, queue and SLA views, catalog context, tasks, problems, and comments |
| Agent | Everyday ticket handling, tasks, problems, time entries, attachments, and work views |
| Knowledge | Knowledge searches and article editing, with incident and catalog context |
| Operations | All tools in the active runtime, including directory, assets, changes, releases, procurement, and guarded deletes (149 in the source catalog) |
| Custom | Only the tools selected in the saved profile |

Legacy Full selections map to Operations. Profiles select tools, not account permissions. Delete tools require preview and confirmation. After switching profiles, restart the AI desktop app and use a new chat; a saved selection does not change a running server's tool list.

## Updates and diagnostics

**Check now** looks for a newer published server; **Update** validates and activates that runtime and retains the previous tools if validation fails. This updates the server, not the companion scripts. To update the companion app, update the plugin and launch its setup skill, then choose **Repair**.

**Copy report** produces redacted diagnostics, including whether a credential exists. Review the report before sharing. **Repair** refreshes the companion and its Start shortcut. It keeps a working, newer server that you installed with **Update**.

If opening **SWSD Setup** from Start flashed a PowerShell window and closed, the old shortcut may point to a versioned setup script that is gone. Open the updated SWSD plugin's setup and choose **Install tools** or **Repair** once to replace the shortcut. The new launcher shows a recovery message when startup fails and records the reason in `%LOCALAPPDATA%\swsd-mcp\logs\swsd-settings.log`. Ask IT to review script signing and Internet download marks if Windows PowerShell execution policy blocks setup.

## Credentials and requirements

The token is a per-user Windows Credential Manager entry named `swsd-mcp/api-token`. It is never stored in the plugin, repository, settings file, or persistent environment variables. The server receives it in its process environment. Other processes running as the same Windows user can access that user's credentials.

**Remove saved JSON Web Token** deletes this computer's credential. Fully quit the AI app afterward to stop running servers using their in-memory copy. Revoke the token in SWSD separately if needed.

To remove the local app and tools, close apps using SWSD and select **Diagnostics > Uninstall SWSD Setup**. You can also run `Manage-Swsd.ps1 -Uninstall` from the installed plugin in Windows PowerShell. Settings, custom profiles, and the saved JSON Web Token stay by default. Setup asks separately before removing settings or the saved credential. To remove the plugin entry from your AI app, use that app's plugin controls.

- Windows, Windows PowerShell 5.1, and a local agent with shell access.
- Node.js 24.15+ within major 24 or Node.js 26+, including npm. Node 25 is unsupported. Setup can install the current supported LTS through winget when organizational policy permits.
- Access to the npm registry and your selected SWSD API region, and a personal SWSD token with appropriate account permissions.
- Local tools, companion files, and data live under `%LOCALAPPDATA%\swsd-mcp`. The Start launcher lives under the per-user Programs folder, normally `%LOCALAPPDATA%\Programs\SWSD Setup`.
- Corporate script-signing, AppLocker, and WDAC policies still apply. This is a Windows desktop integration; installation does not create a web/mobile connection or hosted service.

See [SWSD MCP documentation](https://mcp-swsd.pages.dev/) and `ADMIN.md` for deployment and acceptance checks.
