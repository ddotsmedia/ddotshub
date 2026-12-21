using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Crypto;
using Ddotshub.Engine.Reports;
using Ddotshub.Engine.State;
using Ddotshub.Engine.Updates;
using Ddotshub.Engine.WinGet;

namespace Ddotshub.Engine.Tests;

public sealed class FakeUpdatesApi(Func<string, SignedPlan?>? release = null) : IUpdatesApi, IReportSink
{
    public UpdateCheckReq? LastCheck { get; private set; }
    public List<InstallReport> Reports { get; } = [];
    public bool FailReports { get; set; }
    public Task<UpdateCheckRes> CheckUpdatesAsync(UpdateCheckReq req, CancellationToken ct = default)
    {
        LastCheck = req;
        return Task.FromResult(new UpdateCheckRes(DateTimeOffset.UtcNow, req.Items.Select(i => new UpdateCheckItem(i.SourceId, i.Version, "update_available", Guid.NewGuid().ToString(), i.SourceId, "99.0")).ToList()));
    }
    public Task<SignedPlan?> GetClientReleaseAsync(string channel, CancellationToken ct = default) => Task.FromResult(release?.Invoke(channel));
    public Task SendReportAsync(InstallReport report, CancellationToken ct = default)
    {
        if (FailReports) throw new HttpRequestException("offline");
        Reports.Add(report); return Task.CompletedTask;
    }
}

sealed class StaticHandler(byte[] body) : HttpMessageHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) =>
        Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(body) });
}

public class ClientReleaseTests : IDisposable
{
    private readonly ECDsa _key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
    private IReadOnlyDictionary<string, ECDsa> Keys => new Dictionary<string, ECDsa> { [TestSigner.KeyId] = _key };
    public void Dispose() => _key.Dispose();

    private static ClientReleasePayload Rel(string version = "0.3.0", string url = "https://ddotshub.com/dl/ddotshub-0.3.0-win-x64.zip", string? sha = null) =>
        new(1, "client-release", "beta", version, url, sha ?? new string('a', 64), TestSigner.Now, TestSigner.KeyId, "");

    private SignedPlan Sign(byte[] bytes) => new(Convert.ToBase64String(bytes), Convert.ToBase64String(_key.SignData(bytes, HashAlgorithmName.SHA256)), TestSigner.KeyId);
    private SignedPlan Sign(ClientReleasePayload p) => Sign(JsonSerializer.SerializeToUtf8Bytes(p, ContractsJson.Default.ClientReleasePayload));

    [Fact] public void Valid_manifest_verifies() => Assert.Equal("0.3.0", ClientReleaseVerifier.Verify(Sign(Rel()), Keys).Version);

    [Fact]
    public void Tampered_manifest_is_rejected()
    {
        var sp = Sign(Rel());
        var forged = Encoding.UTF8.GetString(Convert.FromBase64String(sp.Payload)).Replace("ddotshub.com", "evil.example");
        Assert.Equal("bad signature", Assert.Throws<PlanRejected>(() => ClientReleaseVerifier.Verify(sp with { Payload = Convert.ToBase64String(Encoding.UTF8.GetBytes(forged)) }, Keys)).Message);
    }

    [Fact]
    public void Plan_and_manifest_cannot_be_swapped()
    {
        using var signer = new TestSigner();
        var plan = PlanVerifier.Read(signer.Sign(TestSigner.Item("7zip.7zip")));
        Assert.Throws<PlanRejected>(() => ClientReleaseVerifier.Verify(plan, signer.Keys));
        Assert.Throws<PlanRejected>(() => PlanVerifier.Verify(Sign(Rel()), Keys, TestSigner.Now));
    }

    [Theory]
    [InlineData("http://ddotshub.com/x.zip")] [InlineData("file:///C:/x.exe")] [InlineData("not a url")]
    public void Non_https_urls_are_rejected(string url) => Assert.Throws<PlanRejected>(() => ClientReleaseVerifier.Verify(Sign(Rel(url: url)), Keys));

    [Fact] public void Unknown_key_is_rejected() => Assert.Equal("unknown key", Assert.Throws<PlanRejected>(() => ClientReleaseVerifier.Verify(Sign(Rel()), new Dictionary<string, ECDsa>())).Message);

    [Theory]
    [InlineData("0.3.0", "0.2.9", true)] [InlineData("0.3.0", "0.3.0", false)] [InlineData("0.3.0", "0.10.0", false)]
    [InlineData("0.3.0", "0.3.0-beta.1", true)] [InlineData("0.3.0-beta.2", "0.3.0", false)]
    public async Task Newer_detection(string latest, string current, bool newer)
    {
        var api = new FakeUpdatesApi(_ => Sign(Rel(latest)));
        Assert.Equal(newer, (await UpdateService.CheckClientAsync(api, Keys, current, "beta"))!.IsNewer);
    }

    [Fact] public async Task No_release_is_null() => Assert.Null(await UpdateService.CheckClientAsync(new FakeUpdatesApi(), Keys, "0.1.0", "beta"));

    [Fact]
    public async Task Download_keeps_only_matching_sha256()
    {
        var body = Encoding.UTF8.GetBytes("client build");
        var dir = Path.Combine(Path.GetTempPath(), "ddh-dl-" + Guid.NewGuid().ToString("N"));
        try
        {
            using var http = new HttpClient(new StaticHandler(body));
            var ok = await UpdateService.DownloadAsync(http, Rel(sha: Convert.ToHexStringLower(SHA256.HashData(body))), dir);
            Assert.Equal(body, await File.ReadAllBytesAsync(ok));
            File.Delete(ok);
            await Assert.ThrowsAsync<PlanRejected>(() => UpdateService.DownloadAsync(http, Rel(sha: new string('0', 64)), dir));
            Assert.Empty(Directory.GetFiles(dir));
        }
        finally { try { Directory.Delete(dir, true); } catch { } }
    }
}

public class AppUpdateAndReportTests
{
    [Fact]
    public async Task Update_check_sends_only_valid_winget_ids_and_versions()
    {
        var wg = new SimulatedWinGet();
        wg.Installed["7zip.7zip"] = "24.09"; wg.Installed["C:\\Users\\bob\\tool.exe"] = "1"; wg.Installed["ARP\\Machine\\X64\\Foo"] = "2"; wg.Installed["Too.Long"] = new string('9', 65);
        var api = new FakeUpdatesApi();
        var res = await UpdateService.CheckAppsAsync(wg, api);
        Assert.Equal([new InstalledItem("7zip.7zip", "24.09")], api.LastCheck!.Items);
        Assert.Single(res.Items);
    }

    [Fact]
    public async Task Empty_inventory_makes_no_request()
    {
        var api = new FakeUpdatesApi();
        Assert.Empty((await UpdateService.CheckAppsAsync(new SimulatedWinGet(), api)).Items);
        Assert.Null(api.LastCheck);
    }

    private static RunReport Run(params (string State, string Evidence)[] items) => new("run-1", Guid.NewGuid().ToString(), TestSigner.Now, TestSigner.Now,
        items.Select(i => new ItemResult(Guid.NewGuid().ToString(), "7zip.7zip", i.State, "24.09", 0, "C:\\Users\\bob\\secret reason", i.Evidence, TestSigner.Now)).ToList());

    [Fact]
    public void Report_strips_everything_but_id_version_state_code()
    {
        var r = InstallReports.From(Run(("installed", "live"), ("failed", "live")), "0.2.0")!;
        var json = JsonSerializer.Serialize(r, ContractsJson.Default.InstallReport);
        Assert.DoesNotContain("Users", json); Assert.DoesNotContain("run-1", json); Assert.DoesNotContain("7zip", json);
        Assert.Equal("live", r.Evidence);
        Assert.Equal("simulated", InstallReports.From(Run(("installed", "live"), ("installed", "simulated")), "0.2.0")!.Evidence);
    }

    [Fact]
    public async Task Reports_are_opt_in_and_never_throw()
    {
        var api = new FakeUpdatesApi();
        Assert.False(await InstallReports.SendIfOptedInAsync(false, api, Run(("installed", "live")), "0.2.0"));
        Assert.Empty(api.Reports);
        Assert.True(await InstallReports.SendIfOptedInAsync(true, api, Run(("installed", "live")), "0.2.0"));
        api.FailReports = true;
        Assert.False(await InstallReports.SendIfOptedInAsync(true, api, Run(("installed", "live")), "0.2.0"));
    }

    [Fact]
    public void Opt_in_defaults_off_and_persists()
    {
        var path = Path.Combine(Path.GetTempPath(), $"ddh-set-{Guid.NewGuid():N}.db");
        using (var s = new StateStore(path)) { Assert.False(s.ReportsOptIn); s.ReportsOptIn = true; }
        using (var s = new StateStore(path)) Assert.True(s.ReportsOptIn);
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { File.Delete(path); } catch { }
    }
}
