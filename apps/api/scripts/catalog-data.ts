// Phase 0 candidate list (PLAN §5) with display metadata. Category/aliases are ours; everything else comes from winget-pkgs.
export const CANDIDATES: { id: string; slug: string; category: string; aliases: string[] }[] = [
  { id: "Google.Chrome", slug: "google-chrome", category: "Browsers", aliases: ["chrome"] },
  { id: "Mozilla.Firefox", slug: "firefox", category: "Browsers", aliases: ["mozilla"] },
  { id: "7zip.7zip", slug: "7-zip", category: "Utilities", aliases: ["7z", "zip", "archive"] },
  { id: "VideoLAN.VLC", slug: "vlc", category: "Media", aliases: ["video player", "vlc media player"] },
  { id: "Notepad++.Notepad++", slug: "notepad-plus-plus", category: "Developer", aliases: ["npp", "notepad"] },
  { id: "Microsoft.VisualStudioCode", slug: "vscode", category: "Developer", aliases: ["vs code", "code"] },
  { id: "Git.Git", slug: "git", category: "Developer", aliases: ["git for windows", "git bash"] },
  { id: "Microsoft.PowerToys", slug: "powertoys", category: "Utilities", aliases: ["fancyzones"] },
  { id: "Microsoft.WindowsTerminal", slug: "windows-terminal", category: "Developer", aliases: ["terminal", "wt"] },
  { id: "Zoom.Zoom", slug: "zoom", category: "Communication", aliases: ["zoom workplace", "meetings"] },
  { id: "SlackTechnologies.Slack", slug: "slack", category: "Communication", aliases: ["chat"] },
  { id: "Discord.Discord", slug: "discord", category: "Communication", aliases: ["voice chat"] },
  { id: "Valve.Steam", slug: "steam", category: "Games", aliases: ["valve"] },
  { id: "Spotify.Spotify", slug: "spotify", category: "Media", aliases: ["music"] },
  { id: "Adobe.Acrobat.Reader.64-bit", slug: "adobe-acrobat-reader", category: "Productivity", aliases: ["pdf", "acrobat"] },
  { id: "KeePassXCTeam.KeePassXC", slug: "keepassxc", category: "Security", aliases: ["password manager", "keepass"] },
  { id: "ShareX.ShareX", slug: "sharex", category: "Utilities", aliases: ["screenshot", "screen capture"] },
  { id: "OBSProject.OBSStudio", slug: "obs-studio", category: "Media", aliases: ["obs", "streaming", "recording"] },
  { id: "Python.Python.3.13", slug: "python-3-13", category: "Developer", aliases: ["python"] },
  { id: "OpenJS.NodeJS.LTS", slug: "nodejs-lts", category: "Developer", aliases: ["node", "npm", "javascript"] },
];

export const PACKS = [
  { slug: "essentials", name: "Essentials", summary: "Browser, archive tool, media player and PDF reader.", ids: ["Mozilla.Firefox", "7zip.7zip", "VideoLAN.VLC", "Adobe.Acrobat.Reader.64-bit"] },
  { slug: "developer", name: "Developer", summary: "Editor, version control, terminal and runtimes.", ids: ["Microsoft.VisualStudioCode", "Git.Git", "Microsoft.WindowsTerminal", "Notepad++.Notepad++", "Python.Python.3.13", "OpenJS.NodeJS.LTS", "7zip.7zip"] },
  { slug: "creator", name: "Creator", summary: "Record, capture and play back media.", ids: ["OBSProject.OBSStudio", "ShareX.ShareX", "VideoLAN.VLC", "7zip.7zip"] },
];

// Fake package used to prove the "approved version unavailable" path. It does not exist in the WinGet source.
export const UNAVAILABLE = { id: "Ddotshub.Unavailable.Simulated", slug: "unavailable-simulated", category: "Utilities", version: "1.0.0" };
