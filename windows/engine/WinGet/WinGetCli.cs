using System.Diagnostics;
using System.Text.Json;

namespace Ddotshub.Engine.WinGet;

/// <summary>Real WinGet. Process + ArgumentList only, never a shell string. Never --force / --ignore-security-hash.</summary>
public sealed class WinGetCli(string evidence = "live", string exe = "winget") : IWinGet
{
    public string Evidence { get; } = evidence;

    internal static string[] InstallArgs(string id, string v, string scope) => ["install", "--id", id, "--exact", "--version", v, "--source", "winget",
        "--scope", scope, "--silent", "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity"];
    internal static string[] ShowArgs(string id, string v) => ["show", "--id", id, "--exact", "--version", v, "--source", "winget", "--accept-source-agreements", "--disable-interactivity"];
    internal static string[] ExportArgs(string file) => ["export", "-o", file, "--include-versions", "--source", "winget", "--accept-source-agreements", "--disable-interactivity"];

    public async Task<string?> VersionAsync(CancellationToken ct = default)
    {
        try { var (code, output) = await RunAsync(["--version"], ct); return code == 0 ? output.Trim() : null; }
        catch (System.ComponentModel.Win32Exception) { return null; } // winget not installed
    }

    public async Task<Inventory> ExportAsync(CancellationToken ct = default)
    {
        var file = Path.Combine(Path.GetTempPath(), $"ddh-inv-{Guid.NewGuid():N}.json");
        try
        {
            await RunAsync(ExportArgs(file), ct); // non-zero when some packages are not in the source; the file is still written
            return File.Exists(file) ? ParseExport(await File.ReadAllTextAsync(file, ct)) : Inventory.Empty;
        }
        finally { File.Delete(file); }
    }

    internal static Inventory ParseExport(string json)
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        using var doc = JsonDocument.Parse(json);
        if (doc.RootElement.TryGetProperty("Sources", out var sources))
            foreach (var s in sources.EnumerateArray())
                if (s.TryGetProperty("Packages", out var pkgs))
                    foreach (var p in pkgs.EnumerateArray())
                        if (p.TryGetProperty("PackageIdentifier", out var id) && p.TryGetProperty("Version", out var v) && id.GetString() is { } i && v.GetString() is { } ver)
                            map[i] = ver;
        return new Inventory(map);
    }

    public async Task<ShowResult> ShowAsync(string id, string version, CancellationToken ct = default)
    {
        var (code, _) = await RunAsync(ShowArgs(id, version), ct);
        return new ShowResult(code == 0, code);
    }

    /// <summary>Read-only probe used by `check`: can the winget source resolve a well-known package?</summary>
    public async Task<bool> SourceReachableAsync(CancellationToken ct = default) =>
        (await RunAsync(["show", "--id", "7zip.7zip", "--exact", "--source", "winget", "--accept-source-agreements", "--disable-interactivity"], ct)).Code == 0;

    public async Task<int> InstallAsync(string id, string version, string scope, CancellationToken ct = default) =>
        (await RunAsync(InstallArgs(id, version, scope), ct)).Code;

    private async Task<(int Code, string Output)> RunAsync(string[] args, CancellationToken ct)
    {
        var psi = new ProcessStartInfo(exe) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
        foreach (var a in args) psi.ArgumentList.Add(a);
        using var p = Process.Start(psi) ?? throw new InvalidOperationException("winget did not start");
        var stdout = p.StandardOutput.ReadToEndAsync(ct);
        _ = p.StandardError.ReadToEndAsync(ct);
        try { await p.WaitForExitAsync(ct); }
        catch (OperationCanceledException) { try { p.Kill(entireProcessTree: true); } catch { /* already gone */ } throw; }
        return (p.ExitCode, await stdout);
    }
}
