# Windows plugin deployment and updates

## Package capabilities

The client 3.4.6 source candidate includes the Windows companion app, a searchable guide for the active runtime (149 tools in the bundled runtime), built-in and custom profiles, appearance themes, runtime updates, redacted diagnostics, offline release notes, ten MCP Apps widgets, and a Credential Manager-backed launcher. It keeps the existing plugin identity, starter prompts, and native compatibility manifest. No hosted service is required. This source update does not promote or install the candidate.

The plugin/client package and server runtime have separate versions. The runtime is pinned to `swsd-mcp@3.7.0` on the MCP SDK v2 packages (`@modelcontextprotocol/server`/`core`/`node` 2.x); the former SDK 1.31.0 override is removed. Server 3.x's documented wire changes (protocol error behavior) apply to the plugin. Installation rejects a recipe that disagrees with the setup script and checks the installed server version.

## Optional workspace deployment through GitHub

The public marketplace at `.agents/plugins/marketplace.json` points to `plugins/swsd` and can be imported into a workspace. A deploying administrator manages that workspace's availability and authentication policy; plugin installation does not grant SolarWinds account access.

For an existing uploaded plugin, follow OpenAI's documented `pluginId` adoption process using the workspace's own deployment configuration. Confirm identity before import to avoid a duplicate. Adoption preserves sharing and workspace policy; afterwards, updates come from GitHub and archive upload no longer replaces that plugin.

In **Admin > Plugins > Add > Import marketplace** use:

- Source: `https://github.com/mikimatsub/swsd-mcp`
- Path: leave empty.
- Branch: the reviewed branch containing these files. Start with `codex/windows-plugin-setup`; use a release branch or main after your review/merge process.

Use the administrator's supported GitHub connection flow if required. Review the result and confirm plugin version 3.4.6 and the setup skill. Preserve an existing deployment's availability and sharing policy; start a new pilot with **Available**.

For later updates, merge reviewed plugin changes into `main` and let the promotion workflow fast-forward `codex/windows-plugin-setup`; do not commit to that branch directly. Then use **Admin > Plugins > Marketplaces > Sync now**, or wait for the daily sync. Review import errors; an invalid update should leave the last working version in place. Do not delete the marketplace to repair access; OpenAI documents that deleting a marketplace deletes its imported plugins.

## Windows deployment

Use your existing Windows deployment process for a supported Node.js version. Users open setup from the updated plugin and choose **Install tools** or **Repair** to install the companion and Start launcher. The installer compiles the Windows launcher locally with the .NET Framework compiler and places it in `FOLDERID_UserProgramFiles\SWSD Setup`. It verifies the Start shortcut before removing an older SWSD shortcut that targets an owned client. If the compiler fails, setup logs the reason and keeps a verified launcher when available. Otherwise the Start shortcut opens setup from the installed plugin package.

Stock Windows 11 uses the Windows PowerShell **Restricted** execution policy. It blocks all scripts, including signed scripts, so initial setup and upgrades from a broken older shortcut require IT to approve the package and deploy scripts allowed by the organization's policy. IT should sign the scripts if the approved policy requires signatures. The setup scripts must run before they can install the launcher. [Windows PowerShell execution policies](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1)

Once installed, the launcher checks the active client, other complete client versions, and the recorded plugin package. Keep the matching package available so **Repair** can restore missing client files. Startup failures, including script policy blocks, show a dialog and record redacted details when the setup log is writable at `%LOCALAPPDATA%\swsd-mcp\logs\swsd-settings.log`.

For removal, use **Diagnostics > Uninstall SWSD Setup** or `Manage-Swsd.ps1 -Uninstall` from the plugin in Windows PowerShell. Only owned shortcuts, launcher files, clients, and the local runtime are removed by default. Settings and in-app profiles require an additional confirmation. The saved JSON Web Token has its own confirmation, also defaulting to No.

The companion's Update action updates only the server runtime. Updating npm globally or leaving the plugin manifest version unchanged does not deliver new companion scripts to existing users. Bump the manifest, `SwsdClientVersion`, and `.mcp.json` launcher path together for every companion/plugin release, sync the existing marketplace, and verify its downloaded package before local repair. A workspace imported from `codex/windows-plugin-setup` continues to follow that branch; changes on main alone do not update it.

The plugin cannot silently show an install-time wizard through an undocumented manifest field. Its supported discovery path is the long description, starter prompt, and setup skill. The Windows settings window provides ongoing local management; it is not an OpenAI account-connection settings page.

## Verify a workspace deployment

After marketplace sync, confirm the downloaded plugin version and runtime recipe. Fully restart the desktop app and run `swsd_health_check` in a new local chat. Use `swsd_get_me` and an authorized read to confirm the expected identity and access.

For a new rollout, an administrator can use a pilot account to verify first-run setup and workspace enable/disable policy. Confirm the setup skill appears before configuring a personal token. Install the tools, open **SWSD Setup** from Start, and enter the token privately. After a desktop restart, confirm that the expected profile, tools, and connection are available.

## Documentation reviewed

- [Windows per-user known folders](https://learn.microsoft.com/en-us/windows/win32/shell/knownfolderid)
- [Windows PowerShell execution policies](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1)
- [Plugin management and migration by pluginId](https://learn.chatgpt.com/docs/enterprise/plugin-management)
- [Plugin capability and permission layers](https://learn.chatgpt.com/docs/enterprise/apps-and-connectors)
- [Supported package components](https://developers.openai.com/plugins/build/plugins)
- [MCP environment variables and desktop configuration](https://learn.chatgpt.com/docs/extend/mcp)
- [OAuth requirements for a future hosted integration](https://developers.openai.com/plugins/build/auth)

## Node.js version

The plugin supports Node.js 24.15+ within major version 24 or Node.js 26+,
including npm. Node 25 is not supported. The server's `engines` field keeps
the minimum at `>=24.15.0`; the Windows helper also rejects Node 25 because
it is end of life. Setup runs npm from the user's own Node install and can
install the current supported Node.js LTS through winget without a version pin.
Primary CI tests Node 24 and 26; Windows plugin and docs CI retain Node 24
to verify the minimum supported line.
