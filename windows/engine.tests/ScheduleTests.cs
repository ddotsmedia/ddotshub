using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Schedule;

namespace Ddotshub.Engine.Tests;

public class ScheduleTests
{
    [Fact]
    public void Task_scheduler_args_are_exact()
    {
        var exe = OperatingSystem.IsWindows() ? @"C:\Program Files\ddotshub\ddotshub-engine.exe" : "/opt/ddotshub/ddotshub-engine";
        Assert.Equal(["/Create", "/F", "/TN", Scheduler.TaskName, "/SC", "WEEKLY", "/D", "SUN", "/ST", "10:00", "/IT", "/TR", $"\"{exe}\" scheduled-run"], Scheduler.CreateArgs(exe, "SUN", "10:00"));
        Assert.Equal(["/Delete", "/F", "/TN", Scheduler.TaskName], Scheduler.DeleteArgs());
    }

    [Theory]
    [InlineData("SUNDAY", "10:00")] [InlineData("SUN", "24:00")] [InlineData("SUN", "9:00")] [InlineData("SUN", "10:00 & calc")]
    public void Bad_schedule_is_refused(string day, string time) => Assert.Throws<ArgumentException>(() => Scheduler.CreateArgs("/x/ddotshub-engine", day, time));

    [Fact] public void Quoted_or_relative_paths_are_refused() => Assert.Throws<ArgumentException>(() => Scheduler.CreateArgs("engine\" & calc", "SUN", "10:00"));
}

/// <summary>Plans signed on demand for whatever package ids are requested, with the scope chosen per id.</summary>
sealed class FakePlans(TestSigner signer, Dictionary<string, (string SourceId, string Scope)> catalogue) : IPlanFactory
{
    public List<IReadOnlyList<string>> Requests { get; } = [];
    /// <summary>When set, every plan after the first is signed with this scope (a server that ignores what was asked).</summary>
    public string? LaterScope { get; set; }
    public Task<string> CreatePlanAsync(IEnumerable<string> ids, CancellationToken ct = default)
    {
        var list = ids.ToList(); Requests.Add(list);
        var later = Requests.Count > 1 ? LaterScope : null;
        var items = list.Select(id =>
        {
            var (src, scope0) = catalogue[id];
            var scope = later ?? scope0;
            return new PlanItem(id, src, new Variant(Guid.NewGuid().ToString(), "x64", "winget", src, "99.0", "Pub", scope, null, "approved", TestSigner.Now.AddDays(30)), null, []);
        }).ToArray();
        return Task.FromResult(signer.Sign(items));
    }
}

public class ScheduledRunTests : IDisposable
{
    private readonly Harness _h = new();
    private readonly string? _oldHome = Environment.GetEnvironmentVariable("DDH_HOME");
    private readonly Dictionary<string, (string, string)> _cat = new();
    private readonly FakeUpdatesApi _api;
    private readonly FakePlans _plans;

    public ScheduledRunTests()
    {
        Environment.SetEnvironmentVariable("DDH_HOME", _h.Dir);
        _h.WinGet.Installed["User.App"] = "1.0"; _h.WinGet.Installed["Machine.App"] = "1.0";
        _api = new FakeUpdatesApi();
        _plans = new FakePlans(_h.Signer, _cat);
    }
    public void Dispose() { Environment.SetEnvironmentVariable("DDH_HOME", _oldHome); _h.Dispose(); }

    private ScheduledRun Run()
    {
        // FakeUpdatesApi offers every inventory item with a fresh package id; map those ids to scopes once the check has run.
        var api = new MappingApi(_api, _cat);
        return new ScheduledRun(_h.WinGet, api, _plans, _h.Status, _h.Store, _h.Signer.Keys) { Now = () => TestSigner.Now, RequireWindows = false };
    }

    [Fact]
    public async Task Check_only_installs_nothing()
    {
        new ScheduleConfig("SUN", "10:00", false, null).Save(_h.Store);
        var r = await Run().RunAsync();
        Assert.Equal(2, r.Offered); Assert.Null(r.Installed); Assert.Empty(_h.WinGet.InstallCalls); Assert.Empty(_plans.Requests);
        Assert.True(File.Exists(Path.Combine(_h.Dir, "scheduled", "last.json")));
    }

    [Fact]
    public async Task Auto_install_without_recorded_consent_installs_nothing()
    {
        new ScheduleConfig("SUN", "10:00", true, null).Save(_h.Store);
        Assert.Null((await Run().RunAsync()).Installed);
        Assert.Empty(_h.WinGet.InstallCalls);
    }

    [Fact]
    public async Task Auto_install_takes_user_scope_only_and_leaves_machine_scope_for_review()
    {
        new ScheduleConfig("SUN", "10:00", true, TestSigner.Now).Save(_h.Store);
        var r = await Run().RunAsync();
        Assert.Equal(["User.App"], _h.WinGet.InstallCalls);
        Assert.Single(r.LeftForReview); Assert.Contains("Machine.App", r.LeftForReview[0]);
        Assert.Equal("installed", Assert.Single(r.Installed!.Items).State);
    }

    [Fact]
    public async Task Unattended_plan_that_is_not_all_user_scope_is_refused()
    {
        new ScheduleConfig("SUN", "10:00", true, TestSigner.Now).Save(_h.Store);
        _plans.LaterScope = "machine";
        await Assert.ThrowsAsync<Ddotshub.Engine.Crypto.PlanRejected>(() => Run().RunAsync());
        Assert.Empty(_h.WinGet.InstallCalls);
    }

    sealed class MappingApi(FakeUpdatesApi inner, Dictionary<string, (string, string)> cat) : Updates.IUpdatesApi
    {
        public async Task<UpdateCheckRes> CheckUpdatesAsync(UpdateCheckReq req, CancellationToken ct = default)
        {
            var res = await inner.CheckUpdatesAsync(req, ct);
            foreach (var i in res.Items) cat[i.PackageId!] = (i.SourceId, i.SourceId.StartsWith("User") ? "user" : "machine");
            return res;
        }
        public Task<SignedPlan?> GetClientReleaseAsync(string channel, CancellationToken ct = default) => inner.GetClientReleaseAsync(channel, ct);
    }
}

public class RevocationTests
{
    sealed class RevocableStatus(bool revoked, bool unreachable = false) : Api.IReleaseStatusClient, Api.IPlanStatusClient
    {
        public Task<IReadOnlyList<ReleaseStatus>> GetAsync(IEnumerable<string> ids, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<ReleaseStatus>>(ids.Select(i => new ReleaseStatus(null, i, "approved")).ToList());
        public Task<bool> IsRevokedAsync(string planId, CancellationToken ct = default) => unreachable ? throw new HttpRequestException("down") : Task.FromResult(revoked);
    }

    [Theory]
    [InlineData(true, false)] [InlineData(false, true)]
    public async Task Revoked_or_unknown_plan_installs_nothing(bool revoked, bool unreachable)
    {
        using var h = new Harness();
        var runner = new Pipeline.PlanRunner(new Pipeline.EngineOptions(h.WinGet, new RevocableStatus(revoked, unreachable), h.Store, h.Signer.Keys) { Consent = true, Now = () => TestSigner.Now });
        var report = await runner.RunAsync(h.Signer.Sign(TestSigner.Item("7zip.7zip")));
        Assert.Empty(h.WinGet.InstallCalls);
        Assert.Contains("revoked", Assert.Single(report.Items).Reason);
    }

    [Fact]
    public async Task Live_plan_installs()
    {
        using var h = new Harness();
        var runner = new Pipeline.PlanRunner(new Pipeline.EngineOptions(h.WinGet, new RevocableStatus(false), h.Store, h.Signer.Keys) { Consent = true, Now = () => TestSigner.Now });
        await runner.RunAsync(h.Signer.Sign(TestSigner.Item("7zip.7zip")));
        Assert.Equal(["7zip.7zip"], h.WinGet.InstallCalls);
    }
}
