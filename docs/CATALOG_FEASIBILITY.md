# Catalogue feasibility (Phase 0)

Source: microsoft/winget-pkgs manifests (the data behind `winget show --source winget`), read 2026-12-21 by `apps/api/scripts/import-candidates.ts`.
Evidence: **live** manifest data. `winget show` itself was not run (no Windows host in the build container); the Sandbox proof re-checks the three proof apps on Windows.

| WinGet ID | Latest version | Installer type (x64) | Scope | Elevation | Licence | SHA-256 (x64) | Decision | Reason |
|---|---|---|---|---|---|---|---|---|
| Google.Chrome | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| Mozilla.Firefox | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| 7zip.7zip | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| VideoLAN.VLC | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| Notepad++.Notepad++ | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| Microsoft.VisualStudioCode | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| Git.Git | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| Microsoft.PowerToys | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| Microsoft.WindowsTerminal | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| Zoom.Zoom | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| SlackTechnologies.Slack | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| Discord.Discord | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| Valve.Steam | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| Spotify.Spotify | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| Adobe.Acrobat.Reader.64-bit | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| KeePassXCTeam.KeePassXC | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| ShareX.ShareX | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| OBSProject.OBSStudio | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| Python.Python.3.13 | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |
| OpenJS.NodeJS.LTS | — |  |  |  | — | — | **exclude** | ID not found in winget-pkgs |

Included: 0 / 20. All rows enter the database as **candidate**; nothing is approved without reviewer evidence.
