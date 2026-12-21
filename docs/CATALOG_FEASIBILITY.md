# Catalogue feasibility (Phase 0)

Source: microsoft/winget-pkgs manifests (the data behind `winget show --source winget`), read 2026-12-20 by `apps/api/scripts/import-candidates.ts`.
Evidence: **live** manifest data. `winget show` itself was not run (no Windows host in the build container); the Sandbox proof re-checks the three proof apps on Windows.

| WinGet ID | Latest version | Installer type (x64) | Scope | Elevation | Licence | SHA-256 (x64) | Decision | Reason |
|---|---|---|---|---|---|---|---|---|
| Google.Chrome | 159.0.8154.113 | wix | machine | elevatesSelf | [Freeware](https://www.google.com/chrome/terms/) | `530d3deb436d…` | **include** | licence: Freeware; link only, never redistribute |
| Mozilla.Firefox | 162.0.1 | nullsoft | machine | unspecified | [MPL-2.0](https://www.mozilla.org/MPL/2.0) | `bddeb1a597f3…` | **include** | ok |
| 7zip.7zip | 26.06 | exe, wix | machine | elevatesSelf | [LGPL-2.1](https://7-zip.org/license.txt) | `9b697f65ecc2…` | **include** | ok |
| VideoLAN.VLC | 3.0.24 | nullsoft, wix, zip | machine, undeclared | elevatesSelf, unspecified | [GPL-2.0](https://code.videolan.org/videolan/vlc/-/blob/HEAD/COPYING) | `d711e1e1fe52…` | **include** | scope not declared in manifest; engine passes --scope machine (verify in Sandbox); zip/portable installer |
| Notepad++.Notepad++ | 8.9.9.1 | nullsoft, wix, zip | machine, undeclared | elevatesSelf, unspecified | [GPL-3.0-or-later](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/HEAD/LICENSE) | `ce3267f5c4e7…` | **include** | scope not declared in manifest; engine passes --scope machine (verify in Sandbox); zip/portable installer |
| Microsoft.VisualStudioCode | 1.151.1 | inno | user, machine | unspecified | [Microsoft Software License](https://code.visualstudio.com/license) | `d83d74ea0a88…` | **include** | ok |
| Git.Git | 2.56.1.2 | inno | user, machine | elevatesSelf | [GPL-2.0](https://github.com/git-for-windows/build-extra/blob/HEAD/LICENSE.txt) | `4666c08263a3…` | **include** | ok |
| Microsoft.PowerToys | 0.102.3290 | burn | user, machine | unspecified, elevatesSelf | [MIT](https://github.com/microsoft/PowerToys/blob/HEAD/LICENSE) | `5b65a6711d21…` | **include** | ok |
| Microsoft.WindowsTerminal | 1.25.3521.0 | msix | user | unspecified | [MIT](https://github.com/microsoft/terminal/blob/main/LICENSE) | `f348822b94bc…` | **include** | user scope only; MSIX: needs App Installer deps in Sandbox |
| Zoom.Zoom | 7.2.51704 | msi | machine | unspecified | [Proprietary](https://explore.zoom.us/en/terms/) | `8e81e0d7dc40…` | **include** | licence: Proprietary; link only, never redistribute |
| SlackTechnologies.Slack | 4.53.304 | exe, msix | user, undeclared | unspecified | [Proprietary](https://slack.com/terms-of-service/user) | `b8c881c92bd1…` | **include** | scope not declared in manifest; engine passes --scope machine (verify in Sandbox); MSIX: needs App Installer deps in Sandbox; licence: Proprietary; link only, never redistribute |
| Discord.Discord | 1.0.9275 | exe | user | unspecified | [Proprietary](https://discord.com/terms) | `03e217941678…` | **include** | user scope only; licence: Proprietary; link only, never redistribute |
| Valve.Steam | 2.10.91.91 |  |  |  | [Proprietary](https://store.steampowered.com/subscriber_agreement/) | — | **exclude** | no x64 installer |
| Spotify.Spotify | 1.3.14.3042.gfdd7fef95d9f | exe | user | elevationProhibited | [Proprietary](https://www.spotify.com/legal/end-user-agreement/) | `ceba3041c274…` | **include** | user scope only; refuses elevated install → user scope; licence: Proprietary; link only, never redistribute |
| Adobe.Acrobat.Reader.64-bit | 26.003.22210 | exe | machine | unspecified | Proprietary | `0e2c062df26a…` | **include** | no licence URL in manifest; licence: Proprietary; link only, never redistribute |
| KeePassXCTeam.KeePassXC | 2.8.0 | wix | machine | unspecified | [GPL-2.0-or-later](https://github.com/keepassxreboot/keepassxc/blob/HEAD/COPYING) | `4f105af5ba78…` | **include** | ok |
| ShareX.ShareX | 22.5.0 | inno | user, machine | unspecified | [GPL-3.0](https://github.com/ShareX/ShareX/blob/HEAD/LICENSE.txt) | `0ac699fde6d2…` | **include** | ok |
| OBSProject.OBSStudio | 33.0.3 | nullsoft | machine | unspecified | [GPL-2.0](https://github.com/obsproject/obs-studio/blob/HEAD/COPYING) | `700be33c0146…` | **include** | ok |
| Python.Python.3.13 | 3.13.17 | burn | user, machine | unspecified, elevatesSelf | [PSF-2.0](https://docs.python.org/3/license.html) | `5da012101ba2…` | **include** | ok |
| OpenJS.NodeJS.LTS | 26.15.1 | wix | machine | elevatesSelf | [MIT](https://github.com/nodejs/node/blob/v26.15.1/LICENSE) | `23756b66f381…` | **include** | ok |

Included: 19 / 20. All rows enter the database as **candidate**; nothing is approved without reviewer evidence.
