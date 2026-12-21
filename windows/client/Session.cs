using Ddotshub.Engine.Api;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Crypto;
using Ddotshub.Engine.Pipeline;
using Ddotshub.Engine.Reports;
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
    public static string Version { get; } = UpdateService.CurrentVersion(typeof(Session).Assembly);

    public async Task LoadAsync(string? file, string? code)
    {
        var json = file is not null ? await File.ReadAllTextAsync(file) : await DdhApi.Create(Api).FetchPlanByCodeAsync(code!);
        Accept(json);
    }

    /// <summary>"Update selected": a fresh signed plan from the server, reviewed and consented to like any other plan.</summary>
    public async Task LoadUpdatePlanAsync(IEnumerable<string> packageIds) => Accept(await DdhApi.Create(Api).CreatePlanAsync(packageIds));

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
}
