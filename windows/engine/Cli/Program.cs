using System.Text.Json;
using Ddotshub.Engine.Api;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Crypto;
using Ddotshub.Engine.Logging;
using Ddotshub.Engine.Pipeline;
using Ddotshub.Engine.Fleet;
using Ddotshub.Engine.Reports;
using Ddotshub.Engine.Schedule;
using Ddotshub.Engine.State;
using Ddotshub.Engine.Updates;
using Ddotshub.Engine.WinGet;

namespace Ddotshub.Engine.Cli;

public static class Program
{
    private const string Usage = """
        ddotshub-engine run --plan <file.ddplan> | --code XXXX-XXXX [--api URL] [--simulate] [--yes] [--report out.json]
        ddotshub-engine retry --run <id> [--api URL] [--simulate] [--report out.json]
        ddotshub-engine check
        ddotshub-engine inventory [--simulate] [--json]
        ddotshub-engine updates [--api URL] [--simulate] [--plan out.ddplan]
        ddotshub-engine client-update [--api URL] [--channel beta|stable] [--download DIR]
        ddotshub-engine settings [--reports on|off]
        ddotshub-engine schedule --day MON..SUN --at HH:mm [--auto-install] | --off
        ddotshub-engine scheduled-run [--api URL]
        ddotshub-engine enroll --token TOKEN --label NAME [--api URL] [--allow-remote-install]   (or set DDH_ENROLL_TOKEN instead of --token)
        ddotshub-engine fleet-sync [--api URL] [--simulate]
        ddotshub-engine fleet-leave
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
                "inventory" => await InventoryAsync(a, cts.Token),
                "updates" => await UpdatesAsync(a, cts.Token),
                "client-update" => await ClientUpdateAsync(a, cts.Token),
                "settings" => Settings(a),
                "schedule" => Schedule(a),
                "scheduled-run" => await ScheduledRunAsync(a, cts.Token),
                "enroll" => await EnrollAsync(a, cts.Token),
                "fleet-sync" => await FleetSyncAsync(a, cts.Token),
                "fleet-leave" => FleetLeave(),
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

    private static string Api(Dictionary<string, string?> a) => a.GetValueOrDefault("api") ?? Environment.GetEnvironmentVariable("DDH_API") ?? "https://ddotshub.com";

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
        var fetcher = DdhApi.Create(Api(a));
        if (a.GetValueOrDefault("plan") is { } file) json = await File.ReadAllTextAsync(file, ct);
        else if (a.GetValueOrDefault("code") is { } code) json = await fetcher.FetchPlanByCodeAsync(code, ct);
        else return Fail(Usage, 2);
        var consent = a.ContainsKey("yes") || (!Console.IsInputRedirected && Confirm(json));
        using var store = new StateStore(StateStore.DefaultPath());
        var report = await Build(a, store, consent).RunAsync(json, ct);
        await MaybeSendReport(a, store, report, ct);
        if (await fetcher.UploadJobResultsAsync(report, ct)) Console.WriteLine("results sent to your technician's job");
        return await Emit(report, a.GetValueOrDefault("report"), ct);
    }

    private static async Task<int> RetryAsync(Dictionary<string, string?> a, CancellationToken ct)
    {
        if (a.GetValueOrDefault("run") is not { } run) return Fail(Usage, 2);
        using var store = new StateStore(StateStore.DefaultPath());
        var report = await Build(a, store, consent: true).RetryAsync(run, ct);
        await MaybeSendReport(a, store, report, ct);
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

    private static async Task MaybeSendReport(Dictionary<string, string?> a, StateStore store, RunReport report, CancellationToken ct)
    {
        if (await InstallReports.SendIfOptedInAsync(store.ReportsOptIn, DdhApi.Create(Api(a)), report, UpdateService.CurrentVersion(), ct))
            Console.WriteLine("anonymous result report sent (package id, version, state, error code)");
    }

    private static IWinGet WinGetFor(Dictionary<string, string?> a) => a.ContainsKey("simulate") ? new SimulatedWinGet() : new WinGetCli();

    /// <summary>Prints exactly what an update check would send.</summary>
    private static async Task<int> InventoryAsync(Dictionary<string, string?> a, CancellationToken ct)
    {
        var items = UpdateService.ToInstalled(await WinGetFor(a).ExportAsync(ct));
        if (a.ContainsKey("json")) { Console.WriteLine(JsonSerializer.Serialize(items, ContractsJson.Default.IReadOnlyListInstalledItem)); return 0; }
        foreach (var i in items) Console.WriteLine($"{i.SourceId,-48} {i.Version}");
        Console.WriteLine($"{items.Count} WinGet packages (only these ids and versions are sent by `updates`)");
        return 0;
    }

    private static async Task<int> UpdatesAsync(Dictionary<string, string?> a, CancellationToken ct)
    {
        var api = DdhApi.Create(Api(a));
        var res = await UpdateService.CheckAppsAsync(WinGetFor(a), api, ct);
        var offers = res.Items.Where(i => i.Status == UpdateStatusValues.UpdateAvailable).ToList();
        foreach (var i in res.Items.Where(i => i.Status != UpdateStatusValues.NotInCatalogue))
            Console.WriteLine($"{i.Name ?? i.SourceId,-32} {i.InstalledVersion,-16} -> {i.ApprovedVersion ?? "-",-16} {i.Status}");
        Console.WriteLine($"{offers.Count} approved update(s); {res.Items.Count(i => i.Status == UpdateStatusValues.NotInCatalogue)} installed app(s) are not in the catalogue");
        if (a.GetValueOrDefault("plan") is { } file && offers.Count > 0)
        {
            var json = await api.CreatePlanAsync(offers.Select(o => o.PackageId!).Take(50), ct);
            PlanVerifier.Verify(PlanVerifier.Read(json), KeyStore.Embedded(), DateTimeOffset.UtcNow); // never write a plan we would reject
            await File.WriteAllTextAsync(file, json, ct);
            Console.WriteLine($"update plan written to {file}; review and install with: ddotshub-engine run --plan {file}");
        }
        return 0;
    }

    private static async Task<int> ClientUpdateAsync(Dictionary<string, string?> a, CancellationToken ct)
    {
        var channel = a.GetValueOrDefault("channel") ?? "stable";
        var current = UpdateService.CurrentVersion();
        var u = await UpdateService.CheckClientAsync(DdhApi.Create(Api(a)), KeyStore.Embedded(), current, channel, ct);
        if (u is null) { Console.WriteLine($"no {channel} client release published"); return 0; }
        Console.WriteLine($"current {current}, latest {u.Release.Channel} {u.Release.Version} ({(u.IsNewer ? "update available" : "up to date")})");
        if (u.IsNewer && a.GetValueOrDefault("download") is { } dir)
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
            Console.WriteLine($"downloaded and SHA-256 verified: {await UpdateService.DownloadAsync(http, u.Release, dir, ct)}");
        }
        return 0;
    }

    private static int Settings(Dictionary<string, string?> a)
    {
        using var store = new StateStore(StateStore.DefaultPath());
        if (a.GetValueOrDefault("reports") is { } v)
        {
            if (v is not ("on" or "off")) return Fail("--reports must be on or off", 2);
            store.ReportsOptIn = v == "on";
        }
        Console.WriteLine($"reports  {(store.ReportsOptIn ? "on" : "off")} (anonymous: package id, version, state, error code)");
        return 0;
    }

    private static int Schedule(Dictionary<string, string?> a)
    {
        using var store = new StateStore(StateStore.DefaultPath());
        if (a.ContainsKey("off")) { ScheduleConfig.Clear(store); var c = Scheduler.Unregister(); Console.WriteLine("weekly update check removed"); return c == 0 ? 0 : 1; }
        var day = a.GetValueOrDefault("day")?.ToUpperInvariant() ?? "SUN"; var at = a.GetValueOrDefault("at") ?? "10:00";
        if (!Scheduler.Valid(day, at)) return Fail("--day must be MON..SUN and --at HH:mm", 2);
        var auto = a.ContainsKey("auto-install");
        if (auto && !a.ContainsKey("yes"))
        {
            Console.Write("Install approved updates for user-scope apps automatically every week? Admin-scope updates are always left for you. [y/N] ");
            if (Console.IsInputRedirected || Console.ReadLine()?.Trim().Equals("y", StringComparison.OrdinalIgnoreCase) != true) return Fail("automatic installs need explicit consent", 4);
        }
        new ScheduleConfig(day, at, auto, auto ? DateTimeOffset.UtcNow : null).Save(store);
        var code = Scheduler.Register(Environment.ProcessPath ?? Scheduler.EnginePath(), day, at);
        Console.WriteLine(code == 0 ? $"weekly update check: {day} {at}, {(auto ? "installs approved user-scope updates" : "check only")}" : $"schtasks failed ({code})");
        return code == 0 ? 0 : 1;
    }

    private static async Task<int> ScheduledRunAsync(Dictionary<string, string?> a, CancellationToken ct)
    {
        using var store = new StateStore(StateStore.DefaultPath());
        var api = DdhApi.Create(Api(a));
        var r = await new ScheduledRun(new WinGetCli(), api, api, api, store, KeyStore.Embedded()).RunAsync(ct);
        if (r.Installed is { } rep) await MaybeSendReport(a, store, rep, ct);
        Console.WriteLine($"{r.Offered} approved update(s); installed {r.Installed?.Items.Count(i => i.State is "installed" or "current") ?? 0}; left for review {r.LeftForReview.Count}");
        return 0;
    }

    private static async Task<int> EnrollAsync(Dictionary<string, string?> a, CancellationToken ct)
    {
        // Prefer DDH_ENROLL_TOKEN over --token: command lines show up in process lists and shell history.
        var token = Environment.GetEnvironmentVariable("DDH_ENROLL_TOKEN") is { Length: > 0 } envToken ? envToken : a.GetValueOrDefault("token");
        if (token is null || a.GetValueOrDefault("label") is not { } label) return Fail(Usage, 2);
        var api = DdhApi.SafeBase(Api(a)).ToString();
        var r = await DdhApi.Create(api).EnrollAsync(new EnrollReq(token, label), ct);
        using var store = new StateStore(StateStore.DefaultPath());
        FleetCredentials.Save(store, r, a.ContainsKey("allow-remote-install"));
        store.SetSetting(FleetCredentials.ApiKey, api); // the device token is only ever sent back to the server that issued it
        Console.WriteLine($"enrolled in {r.OrgName} ({r.Ring} ring) as {label}; remote installs on this PC: {(a.ContainsKey("allow-remote-install") ? "allowed when the organisation enables them" : "never")}");
        return 0;
    }

    private static async Task<int> FleetSyncAsync(Dictionary<string, string?> a, CancellationToken ct)
    {
        using var store = new StateStore(StateStore.DefaultPath());
        var enrolledApi = store.GetSetting(FleetCredentials.ApiKey) is { Length: > 0 } s ? s : DdhApi.SafeBase(Api(a)).ToString();
        if (a.GetValueOrDefault("api") is { } given && DdhApi.SafeBase(given).ToString() != enrolledApi)
            return Fail($"this PC is enrolled with {enrolledApi}; refusing to send its device token to {given}", 2);
        var api = DdhApi.Create(enrolledApi);
        var r = await new FleetSync(WinGetFor(a), api, api, store, KeyStore.Embedded()) { RequireWindows = !a.ContainsKey("simulate") }.RunAsync(ct);
        Console.WriteLine($"{r.OrgName}: policy r{r.PolicyRev?.ToString() ?? "-"}  ok {r.Ok}  missing {r.Missing}  outdated {r.Outdated}  remote installs {(r.RemoteInstall ? "on" : "off (report only)")}");
        if (r.Installed is { } rep) foreach (var i in rep.Items) Console.WriteLine($"  {i.SourceId,-36} {i.State}");
        return 0;
    }

    private static int FleetLeave()
    {
        using var store = new StateStore(StateStore.DefaultPath());
        FleetCredentials.Clear(store);
        Console.WriteLine("fleet credentials removed from this PC (ask an admin to retire the device to free its seat)");
        return 0;
    }
}
