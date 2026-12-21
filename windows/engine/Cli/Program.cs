using System.Text.Json;
using Ddotshub.Engine.Api;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Crypto;
using Ddotshub.Engine.Logging;
using Ddotshub.Engine.Pipeline;
using Ddotshub.Engine.State;
using Ddotshub.Engine.WinGet;

namespace Ddotshub.Engine.Cli;

public static class Program
{
    private const string Usage = """
        ddotshub-engine run --plan <file.ddplan> | --code XXXX-XXXX [--api URL] [--simulate] [--yes] [--report out.json]
        ddotshub-engine retry --run <id> [--api URL] [--simulate] [--report out.json]
        ddotshub-engine check
        """;

    public static async Task<int> Main(string[] args)
    {
        if (args.Length == 0) { Console.Error.WriteLine(Usage); return 2; }
        var a = ParseArgs(args.Skip(1).ToArray());
        var home = StateStore.DataDir();
        Directory.CreateDirectory(home);
        Serilog.Log.Logger = RedactingFormatter.Create(home);
        using var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };
        try
        {
            return args[0] switch
            {
                "check" => await CheckAsync(a, cts.Token),
                "run" => await RunAsync(a, cts.Token),
                "retry" => await RetryAsync(a, cts.Token),
                _ => Fail(Usage, 2),
            };
        }
        catch (PlanRejected e) { return Fail($"plan rejected: {e.Message}", 3); }
        catch (ConsentRequired e) { return Fail(e.Message, 4); }
        catch (OperationCanceledException) { return Fail("cancelled", 5); }
        catch (Exception e) { Serilog.Log.Error(e, "unhandled"); return Fail(RedactingFormatter.Redact(e.Message), 1); }
        finally { await Serilog.Log.CloseAndFlushAsync(); }
    }

    private static int Fail(string msg, int code) { Console.Error.WriteLine(msg); return code; }

    internal static Dictionary<string, string?> ParseArgs(string[] args)
    {
        var d = new Dictionary<string, string?>();
        for (var i = 0; i < args.Length; i++)
        {
            if (!args[i].StartsWith("--")) continue;
            var k = args[i][2..];
            d[k] = i + 1 < args.Length && !args[i + 1].StartsWith("--") ? args[++i] : null;
        }
        return d;
    }

    private static string Api(Dictionary<string, string?> a) => a.GetValueOrDefault("api") ?? Environment.GetEnvironmentVariable("DDH_API") ?? "http://127.0.0.1:3411";

    private static PlanRunner Build(Dictionary<string, string?> a, StateStore store, bool consent)
    {
        IWinGet wg = a.ContainsKey("simulate") ? new SimulatedWinGet() : new WinGetCli();
        var evidence = wg is WinGetCli && Environment.GetEnvironmentVariable("DDH_EVIDENCE") == "live-ci" ? "live-ci" : null;
        return new PlanRunner(new EngineOptions(wg, DdhApi.Create(Api(a)), store, KeyStore.Embedded())
            { Consent = consent, RequireWindows = wg is WinGetCli, EvidenceOverride = evidence });
    }

    private static async Task<int> RunAsync(Dictionary<string, string?> a, CancellationToken ct)
    {
        string json;
        if (a.GetValueOrDefault("plan") is { } file) json = await File.ReadAllTextAsync(file, ct);
        else if (a.GetValueOrDefault("code") is { } code) json = await DdhApi.Create(Api(a)).FetchPlanByCodeAsync(code, ct);
        else return Fail(Usage, 2);
        var consent = a.ContainsKey("yes") || (!Console.IsInputRedirected && Confirm(json));
        using var store = new StateStore(StateStore.DefaultPath());
        var report = await Build(a, store, consent).RunAsync(json, ct);
        return await Emit(report, a.GetValueOrDefault("report"), ct);
    }

    private static async Task<int> RetryAsync(Dictionary<string, string?> a, CancellationToken ct)
    {
        if (a.GetValueOrDefault("run") is not { } run) return Fail(Usage, 2);
        using var store = new StateStore(StateStore.DefaultPath());
        var report = await Build(a, store, consent: true).RetryAsync(run, ct);
        return await Emit(report, a.GetValueOrDefault("report"), ct);
    }

    /// <summary>Interactive consent: shows exactly what will change before anything is installed.</summary>
    private static bool Confirm(string json)
    {
        var p = PlanVerifier.Verify(PlanVerifier.Read(json), KeyStore.Embedded(), DateTimeOffset.UtcNow);
        Console.WriteLine("ddotshub will install (exact WinGet id, version, scope):");
        foreach (var i in p.Items)
        {
            Console.WriteLine($"  {i.Name,-32} {i.Variant.SourceId} {i.Variant.Version} ({i.Variant.Scope})  licence: {i.LicenceUrl ?? "see publisher"}");
            foreach (var pr in i.KnownPrompts) Console.WriteLine($"      may prompt: {pr}");
        }
        Console.Write("Proceed? [y/N] ");
        return Console.ReadLine()?.Trim().Equals("y", StringComparison.OrdinalIgnoreCase) == true;
    }

    private static async Task<int> Emit(RunReport r, string? path, CancellationToken ct)
    {
        path ??= Path.Combine(StateStore.DataDir(), "reports", $"{r.RunId}.json");
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        await File.WriteAllTextAsync(path, JsonSerializer.Serialize(r, ContractsJson.Default.RunReport), ct);
        Console.WriteLine($"run {r.RunId}");
        Console.WriteLine($"{"item",-36} {"state",-16} {"version",-16} evidence");
        foreach (var i in r.Items) Console.WriteLine($"{i.SourceId,-36} {i.State,-16} {i.DetectedVersion ?? "-",-16} {i.Evidence}  {i.Reason}");
        Console.WriteLine($"report: {path}");
        return r.Items.Any(i => i.State is "failed" or "unconfirmed") ? 10 : 0;
    }

    private static async Task<int> CheckAsync(Dictionary<string, string?> a, CancellationToken ct)
    {
        var wg = new WinGetCli();
        var version = await wg.VersionAsync(ct);
        long? free = null;
        try { free = new DriveInfo(Path.GetPathRoot(Environment.SystemDirectory) is { Length: > 0 } r ? r : "/").AvailableFreeSpace; } catch { }
        var reachable = version is not null && await wg.SourceReachableAsync(ct);
        Console.WriteLine($"os       {Environment.OSVersion.VersionString} {System.Runtime.InteropServices.RuntimeInformation.OSArchitecture}");
        Console.WriteLine($"windows11 {OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000)}");
        Console.WriteLine($"winget   {version ?? "missing"}");
        Console.WriteLine($"freeDisk {(free is { } f ? $"{f / (1 << 20)} MB" : "unknown")}");
        Console.WriteLine($"source   {(reachable ? "reachable" : "unreachable")}");
        Console.WriteLine($"keys     {string.Join(",", KeyStore.Embedded().Keys)}");
        return version is null ? 1 : 0;
    }
}
