using Ddotshub.Engine.Api;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Crypto;
using Ddotshub.Engine.Pipeline;
using Ddotshub.Engine.Reports;
using Ddotshub.Engine.Schedule;
using Ddotshub.Engine.State;
using Ddotshub.Engine.Updates;
using Ddotshub.Engine.WinGet;

namespace Ddotshub.Client;

public sealed class Session
{
    public const string ChannelKey = "client.channel";
    public string? LaunchArg { get; set; }
    public string Api { get; set; } = Environment.GetEnvironmentVariable("DDH_API") ?? "https://ddotshub.com";
    public string? PlanJson { get; private set; }
    public PlanPayload? Plan { get; private set; }
    public bool LastReportSent { get; private set; }
    public bool JobResultsSent { get; private set; }
    public bool IsTechnicianJob => _fetcher?.Job is not null;
    private DdhApi? _fetcher;
    public static string Version { get; } = UpdateService.CurrentVersion(typeof(Session).Assembly);

    public async Task LoadAsync(string? file, string? code)
    {
        _fetcher = DdhApi.Create(Api);
        var json = file is not null ? await File.ReadAllTextAsync(file) : await _fetcher.FetchPlanByCodeAsync(code!);
        Accept(json);
    }

    /// <summary>"Update selected": a fresh signed plan from the server, reviewed and consented to like any other plan.</summary>
    public async Task LoadUpdatePlanAsync(IEnumerable<string> packageIds) { _fetcher = null; Accept(await DdhApi.Create(Api).CreatePlanAsync(packageIds)); }

    private void Accept(string json)
    {
        Plan = PlanVerifier.Verify(PlanVerifier.Read(json), KeyStore.Embedded(), DateTimeOffset.UtcNow); // reject before showing anything
        PlanJson = json;
    }

    public async Task<RunReport> InstallAsync(IProgress<string> progress, CancellationToken ct)
    {
        using var store = new StateStore(StateStore.DefaultPath());
        var api = DdhApi.Create(Api);
        var runner = new PlanRunner(new EngineOptions(new WinGetCli(), api, store, KeyStore.Embedded()) { Consent = true, RequireWindows = true, Progress = progress });
        var report = await runner.RunAsync(PlanJson!, ct);
        LastReportSent = await InstallReports.SendIfOptedInAsync(store.ReportsOptIn, api, report, Version, CancellationToken.None);
        try { JobResultsSent = _fetcher is not null && await _fetcher.UploadJobResultsAsync(report, CancellationToken.None); } catch (HttpRequestException) { JobResultsSent = false; }
        return report;
    }

    public bool ReportsOptIn
    {
        get { using var s = new StateStore(StateStore.DefaultPath()); return s.ReportsOptIn; }
        set { using var s = new StateStore(StateStore.DefaultPath()); s.ReportsOptIn = value; }
    }

    /// <summary>Beta builds follow the beta channel unless the user switches to stable.</summary>
    public string Channel
    {
        get { using var s = new StateStore(StateStore.DefaultPath()); return s.GetSetting(ChannelKey) is "stable" ? "stable" : "beta"; }
        set { using var s = new StateStore(StateStore.DefaultPath()); s.SetSetting(ChannelKey, value == "stable" ? "stable" : "beta"); }
    }

    public Task<UpdateCheckRes> CheckAppUpdatesAsync(CancellationToken ct = default) => UpdateService.CheckAppsAsync(new WinGetCli(), DdhApi.Create(Api), ct);

    public Task<ClientUpdate?> CheckClientAsync(CancellationToken ct = default) =>
        UpdateService.CheckClientAsync(DdhApi.Create(Api), KeyStore.Embedded(), Version, Channel, ct);

    public async Task<string> DownloadClientAsync(ClientReleasePayload rel, CancellationToken ct = default)
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
        return await UpdateService.DownloadAsync(http, rel, Path.Combine(StateStore.DataDir(), "downloads"), ct);
    }

    public ScheduleConfig? Schedule { get { using var s = new StateStore(StateStore.DefaultPath()); return ScheduleConfig.Load(s); } }

    /// <summary>Weekly check via Task Scheduler. autoInstall is the user's standing consent for user-scope updates only.</summary>
    public void SetSchedule(bool on, string day, string time, bool autoInstall)
    {
        using var s = new StateStore(StateStore.DefaultPath());
        if (!on) { ScheduleConfig.Clear(s); Scheduler.Unregister(); return; }
        var exe = Scheduler.EnginePath();
        if (!File.Exists(exe)) throw new FileNotFoundException("ddotshub-engine.exe is missing next to ddotshub.exe; reinstall ddotshub");
        if (Scheduler.Register(exe, day, time) != 0) throw new InvalidOperationException("Windows Task Scheduler refused the task");
        new ScheduleConfig(day, time, autoInstall, autoInstall ? DateTimeOffset.UtcNow : null).Save(s);
    }
}
