using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Ddotshub.Engine.Api;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Crypto;
using Ddotshub.Engine.Pipeline;
using Ddotshub.Engine.State;
using Ddotshub.Engine.Updates;
using Ddotshub.Engine.WinGet;

namespace Ddotshub.Engine.Schedule;

public interface IPlanFactory { Task<string> CreatePlanAsync(IEnumerable<string> packageIds, CancellationToken ct = default); }

public sealed record ScheduleConfig(string Day, string Time, bool AutoInstall, DateTimeOffset? ConsentAt)
{
    public const string DayKey = "schedule.day", TimeKey = "schedule.time", AutoKey = "schedule.autoinstall", ConsentKey = "schedule.consentAt";
    public static ScheduleConfig? Load(StateStore s) => s.GetSetting(DayKey) is { } d && s.GetSetting(TimeKey) is { } t
        ? new(d, t, s.GetSetting(AutoKey) == "on", DateTimeOffset.TryParse(s.GetSetting(ConsentKey), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var c) ? c : null)
        : null;
    public void Save(StateStore s)
    {
        s.SetSetting(DayKey, Day); s.SetSetting(TimeKey, Time); s.SetSetting(AutoKey, AutoInstall ? "on" : "off");
        s.SetSetting(ConsentKey, ConsentAt?.ToString("O") ?? "");
    }
    public static void Clear(StateStore s) { foreach (var k in new[] { DayKey, TimeKey, AutoKey, ConsentKey }) s.SetSetting(k, ""); }
}

/// <summary>Weekly scheduled update check through Windows Task Scheduler (current user, only while signed in, no stored password).</summary>
public static partial class Scheduler
{
    public const string TaskName = @"ddotshub\Weekly update check";
    public static readonly string[] Days = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
    [GeneratedRegex("^([01][0-9]|2[0-3]):[0-5][0-9]$")] private static partial Regex Hhmm();

    public static bool Valid(string day, string time) => Days.Contains(day) && Hhmm().IsMatch(time);

    internal static string[] CreateArgs(string exe, string day, string time)
    {
        if (!Valid(day, time)) throw new ArgumentException("day must be MON..SUN and time HH:mm");
        if (exe.Contains('"') || !Path.IsPathFullyQualified(exe)) throw new ArgumentException("engine path must be absolute");
        return ["/Create", "/F", "/TN", TaskName, "/SC", "WEEKLY", "/D", day, "/ST", time, "/IT", "/TR", $"\"{exe}\" scheduled-run"];
    }
    internal static string[] DeleteArgs() => ["/Delete", "/F", "/TN", TaskName];

    public static int Register(string exe, string day, string time) => Schtasks(CreateArgs(exe, day, time));
    public static int Unregister() => Schtasks(DeleteArgs());

    private static int Schtasks(string[] args)
    {
        var psi = new ProcessStartInfo("schtasks.exe") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        foreach (var a in args) psi.ArgumentList.Add(a);
        using var p = Process.Start(psi) ?? throw new InvalidOperationException("schtasks did not start");
        p.WaitForExit();
        return p.ExitCode;
    }

    /// <summary>The engine next to the running program (the client ships ddotshub-engine.exe beside ddotshub.exe).</summary>
    public static string EnginePath() => Path.Combine(AppContext.BaseDirectory, OperatingSystem.IsWindows() ? "ddotshub-engine.exe" : "ddotshub-engine");
}

public sealed record ScheduledResult(DateTimeOffset CheckedAt, int Offered, IReadOnlyList<string> Offers, IReadOnlyList<string> LeftForReview, RunReport? Installed);

/// <summary>
/// What the scheduled task does. Always: check for approved updates and record them. Only when the user consented to
/// automatic installs: install the user-scope ones through a fresh signed plan with every normal check (signature, expiry,
/// live withdrawal, never downgrade). Machine-scope updates need elevation and are always left for review — no unattended UAC prompts.
/// </summary>
public sealed class ScheduledRun(IWinGet wg, IUpdatesApi updates, IPlanFactory plans, IReleaseStatusClient status, StateStore store, IReadOnlyDictionary<string, ECDsa> keys)
{
    public Func<DateTimeOffset> Now { get; init; } = () => DateTimeOffset.UtcNow;
    public bool RequireWindows { get; init; } = true;

    public async Task<ScheduledResult> RunAsync(CancellationToken ct = default)
    {
        var cfg = ScheduleConfig.Load(store);
        var res = await UpdateService.CheckAppsAsync(wg, updates, ct);
        var offers = res.Items.Where(i => i.Status == UpdateStatusValues.UpdateAvailable && i.PackageId is not null).ToList();
        var names = offers.Select(o => $"{o.Name ?? o.SourceId} {o.InstalledVersion} -> {o.ApprovedVersion}").ToList();
        if (offers.Count == 0 || cfg is not { AutoInstall: true, ConsentAt: not null })
            return Save(new(Now(), offers.Count, names, names, null));

        var plan = PlanVerifier.Verify(PlanVerifier.Read(await plans.CreatePlanAsync(offers.Select(o => o.PackageId!).Take(50), ct)), keys, Now());
        var userScope = plan.Items.Where(i => i.Variant.Scope == ScopeValues.User).Select(i => i.PackageId).ToList();
        var review = plan.Items.Where(i => i.Variant.Scope != ScopeValues.User).Select(i => $"{i.Name} {i.Variant.Version} (needs admin; install from the app)").ToList();
        RunReport? report = null;
        if (userScope.Count > 0)
        {
            var json = await plans.CreatePlanAsync(userScope, ct);
            // Unattended: run only if the plan is exactly what we asked for, all user scope (no elevation prompts, no surprises).
            var second = PlanVerifier.Verify(PlanVerifier.Read(json), keys, Now());
            if (second.Items.Any(i => i.Variant.Scope != ScopeValues.User || !userScope.Contains(i.PackageId, StringComparer.OrdinalIgnoreCase)))
                throw new PlanRejected("scheduled plan contains items that were not requested or are not user scope");
            report = await new PlanRunner(new EngineOptions(wg, status, store, keys) { Consent = true, RequireWindows = RequireWindows, Now = Now }).RunAsync(json, ct);
        }
        return Save(new(Now(), offers.Count, names, review, report));
    }

    private static ScheduledResult Save(ScheduledResult r)
    {
        var dir = Path.Combine(StateStore.DataDir(), "scheduled");
        Directory.CreateDirectory(dir);
        File.WriteAllText(Path.Combine(dir, "last.json"), JsonSerializer.Serialize(new
        {
            checkedAt = r.CheckedAt, offered = r.Offered, offers = r.Offers, leftForReview = r.LeftForReview,
            installed = r.Installed?.Items.Select(i => new { i.SourceId, i.State, i.DetectedVersion }),
        }, new JsonSerializerOptions { WriteIndented = true }));
        return r;
    }
}
