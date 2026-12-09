# Windows plugin verification

Run these checks from the repository root on Windows with the supported Node 24
installation. They require no elevation, desktop configuration changes, token
entry, or Windows Credential Manager writes:

CI builds and packs the current checkout, then runs `node
tests/windows-plugin/check-candidate.mjs`. Pass `--headless` to skip the
visible Start and DPI checks regardless of the environment. The runner temporarily resolves only
the server archive to that local tarball with npm's reported integrity, runs
the isolated install/repair and UI suites, and restores the runtime lockfile
byte for byte in `finally`. This verifies an unpublished release candidate
without publishing it or inventing registry integrity. It also checks custom
profiles through real STDIO using a file, `SWSD_TOOLS`, and their union.
After publication, refresh the recipe with the registry archive's integrity
before distributing the Windows plugin.

For an already published recipe, the individual checks can also be run directly:

```powershell
$env:PSModulePath = $null
npm ci --ignore-scripts --strict-peer-deps --prefix plugins/swsd/runtime
npm audit --audit-level=low --prefix plugins/swsd/runtime
powershell.exe -NoProfile -NonInteractive -File tests/windows-plugin/check-install.ps1
powershell.exe -NoProfile -NonInteractive -File tests/windows-plugin/check-profiles.ps1
powershell.exe -NoProfile -NonInteractive -File tests/windows-plugin/check-ui-handlers.ps1
powershell.exe -NoProfile -NonInteractive -File tests/windows-plugin/check-launcher.ps1
powershell.exe -NoProfile -NonInteractive -STA -File plugins/swsd/scripts/Manage-Swsd.ps1 -ValidateUi
node tests/windows-plugin/check-tool-catalog.mjs plugins/swsd/runtime/node_modules/swsd-mcp/dist
node tests/windows-plugin/check-stdio.mjs plugins/swsd/runtime/node_modules/swsd-mcp/dist
```

The WPF UI self-test never shows a window and saves only temporary settings.
`check-ui-handlers.ps1` also runs `check-ps1-encoding.ps1`, which requires UTF-8
BOMs on every shipped PowerShell script and rejects literal mojibake and implicit
`Get-Content` encodings. The install check verifies copied BOMs, the compiled
launcher and saved shortcut properties, and runs `-ValidateUi` on the installed
client. It also checks legacy migration and separate uninstall consent.
All UI Validate modes replace Credential Manager with a guarded in-memory fixture.
Handler validation exercises real WPF events and the DispatcherTimer worker loop;
clipboard, network, Node installation, and runtime installation use test doubles.
The installation check uses a GUID-named temporary runtime and shortcut folder.
It tests installation, the retained repair recipe, exact copied files, settings
preservation, and rejection of a stale recipe before any installation changes.
Its credential methods throw, and it never touches the real Start menu or desktop
installation. It also checks installed catalog/image hashes and loads the installed
WPF client in ValidateUi mode. The private runtime recipe retains the reviewed
server version (enforced by `tests/unit/pluginRuntimeVersion.test.ts`).
`check-launcher.ps1` checks that a fresh Repair runspace can load Windows
PowerShell modules and that a second launcher error is suppressed while the first
MessageBox call is pending. It uses a stubbed MessageBox.

## Checks that open real windows

The Start shortcut check, DPI check, screenshot capture, and direct
`-ValidateWindow` and `-ValidateDpiChanges` modes skip with exit code 0 unless
`CI=true`, `GITHUB_ACTIONS` is set, or the desktop owner explicitly sets
`SWSD_ALLOW_VISIBLE_UI_TESTS=1`. The candidate runner applies the same guard to
its Start shortcut and DPI steps. The Windows job in `.github/workflows/ci.yml`
runs both checks with GitHub Actions' `CI=true`.

Coding agents must leave `SWSD_ALLOW_VISIBLE_UI_TESTS` unset and must never
simulate CI to open test windows on the owner's desktop. The desktop owner can
set the opt-in in a PowerShell session for a deliberate local run, then remove
it when finished.

```powershell
powershell.exe -NoProfile -STA -File tests/windows-plugin/check-start-menu.ps1
powershell.exe -NoProfile -NonInteractive -STA -File tests/windows-plugin/check-dpi.ps1
```

The Start shortcut check needs a Windows desktop in its session. It shell-opens
the saved fixture shortcut as-is and uses UI Automation to find the real WPF
window and dismiss the native error dialogs. It verifies that relaunch restores
the same window, a concurrent launch exits while a startup dialog is open, and
setup recovers after the entire fixture home goes away.
The check changes script admission only for a fixture child process and replaces
Credential Manager with an in-memory fixture. It removes only its own files and
processes.
The STDIO check uses an in-process credential reader fixture whose write/delete
methods throw. It launches the real PowerShell launcher for each profile, checks
the server version and exact tool list, and verifies the fixture token stays out of protocol output.
The optional argument is the absolute or repository-relative server `dist`
directory; without it, the check uses the recipe's version in the per-user runtime.

These checks run in the Windows CI job. They do not establish native credential
storage, workplace plugin delivery, or successful clean coworker setup. The
separate `check-credentials.ps1` test creates/replaces/deletes a temporary Windows
credential and must only be run with explicit authorization for those changes.
Use the pilot acceptance procedure in `plugins/swsd/ADMIN.md` before deployment.

`Manage-Swsd.ps1 -ValidateWindow` opens an input-disabled fixture, reports native
PerMonitorV2 awareness and actual WPF visual DPI, then automatically closes.
`-ValidateDpiChanges` also visits existing monitors and sends native WM_DPICHANGED
messages in both directions. Foreground availability is reported separately: it
may be unavailable in a headless desktop. `-WindowTestSeconds 1..15` controls the
hold after probing. `-CheckOnly` retains its seven-field JSON status contract.

For an open Appearance dropdown, use `-ValidateWindow -PreviewState appearance
-PreviewTheme dracula -ScreenshotPath <temporary-path>.png` (or `one-light`).
The preview opens the real popup after the window loads and the theme is applied;
the PNG includes its separate WPF visual. This state requires `-ValidateWindow`.
Validation checks Unicode control text against numeric code points, including the
check mark, middle dot, token bullets, caption symbols, and token-help arrow.

After deliberately opting in, capture the preview states in both themes:

```powershell
powershell.exe -NoProfile -NonInteractive -STA -File scripts/Capture-A3Shots.ps1
```

This writes `review-shots/app-{ready,firstrun,jwt-help,error,tools,tool-detail}-{light,dark}.png`
and matching JSON probes. PNGs render the actual WPF visual tree at 96 DPI with
an opaque fallback canvas; they do not capture the wallpaper-dependent DWM effect.
`SWSD_THEME=light|dark` overrides the saved Appearance without changing it and is available only in the UI validation and capture modes.
Run the command with `dist` only when promoting that exact runtime to the
companion pin. While the published pin is active, use the no-argument command
below.

Regenerate friendly catalog metadata with `node scripts/build-a3-catalog.mjs dist`
after compiling the server. CI diffs the catalog against both the pinned runtime
and the current source build, including all annotations and profile memberships.

While the companion recipe still pins a published runtime, run `node
scripts/build-a3-catalog.mjs` after installing that recipe to refresh the
active catalog. The Windows suite checks its descriptions against the lockfile
install and checks candidate tool IDs, annotations, profiles and badges using
`--candidate`. Candidate behavior appears under Upcoming until the runtime
pin and active catalog are promoted together.

The source catalog can include an entry marked `unreleased` while the bundled runtime remains pinned. Before installation the companion uses the bundled catalog entries. After installation it checks the active runtime's profile manifest for tool availability. The candidate catalog check validates any unreleased entry; none is pending while the runtime pin is 3.7.0.
