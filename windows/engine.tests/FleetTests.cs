using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Fleet;

namespace Ddotshub.Engine.Tests;

sealed class FakeFleet(TestSigner signer, FleetDesired desired) : IFleetApi
{
    public List<DeviceReport> Reports { get; } = [];
    public int PlanCalls { get; private set; }
    /// <summary>When set, the "server" signs this instead of the desired items (a compromised or buggy server).</summary>
    public PlanItem[]? Override { get; set; }
    public Task<EnrollRes> EnrollAsync(EnrollReq req, CancellationToken ct = default) => Task.FromResult(new EnrollRes(Guid.NewGuid().ToString(), "tok-" + req.Token, "Acme", "pilot"));
    public List<string> TokensSeen { get; } = [];
    public Task<string> RotateAsync(string t, CancellationToken ct = default) { TokensSeen.Add(t); return Task.FromResult("rot-" + Guid.NewGuid().ToString("N")); }
    public Task<FleetDesired> DesiredAsync(string t, CancellationToken ct = default) { TokensSeen.Add(t); return Task.FromResult(desired); }
    public Task ReportAsync(string t, DeviceReport r, CancellationToken ct = default) { Reports.Add(r); return Task.CompletedTask; }
    public Task<string> DevicePlanAsync(string t, CancellationToken ct = default)
    {
        PlanCalls++;
        return Task.FromResult(signer.Sign(Override ?? desired.Items.Select(i => TestSigner.Item(i.SourceId, i.Version!)).ToArray()));
    }
}

public class FleetTests
{
    private static FleetDesired Want(bool remote) => new("Acme", "pilot", 3, [new DesiredItem(Guid.NewGuid().ToString(), "7zip.7zip", "7-Zip", "24.09"), new DesiredItem(Guid.NewGuid().ToString(), "VideoLAN.VLC", "VLC", "3.0.21")], remote);

    private static async Task<(FleetResult R, FakeFleet Api, Harness H)> Sync(bool serverRemote, bool deviceAllows, bool enrolled = true, PlanItem[]? overridePlan = null)
    {
        var h = new Harness();
        h.WinGet.Installed["7zip.7zip"] = "23.01";
        var api = new FakeFleet(h.Signer, Want(serverRemote)) { Override = overridePlan };
        if (enrolled) FleetCredentials.Save(h.Store, await api.EnrollAsync(new EnrollReq(new string('a', 32), "PC")), deviceAllows);
        var r = await new FleetSync(h.WinGet, api, h.Status, h.Store, h.Signer.Keys) { Now = () => TestSigner.Now, RequireWindows = false }.RunAsync();
        return (r, api, h);
    }

    [Fact]
    public async Task Report_only_by_default()
    {
        var (r, api, h) = await Sync(serverRemote: false, deviceAllows: true);
        using (h)
        {
            Assert.Equal((1, 1, 0), (r.Missing, r.Outdated, r.Ok));
            Assert.Equal(0, api.PlanCalls); Assert.Empty(h.WinGet.InstallCalls);
            Assert.Equal([new InstalledItem("7zip.7zip", "23.01")], Assert.Single(api.Reports).Inventory);
        }
    }

    [Fact]
    public async Task Device_must_opt_in_even_when_the_org_enables_remote_installs()
    {
        var (r, api, h) = await Sync(serverRemote: true, deviceAllows: false);
        using (h) { Assert.False(r.RemoteInstall); Assert.Equal(0, api.PlanCalls); Assert.Empty(h.WinGet.InstallCalls); }
    }

    [Fact]
    public async Task Remote_install_runs_through_a_signed_plan_and_reports_results()
    {
        var (r, api, h) = await Sync(serverRemote: true, deviceAllows: true);
        using (h)
        {
            Assert.Equal(1, api.PlanCalls);
            Assert.Equal(["7zip.7zip", "VideoLAN.VLC"], h.WinGet.InstallCalls);
            Assert.Equal(2, api.Reports.Count); Assert.NotNull(api.Reports[1].Results);
            Assert.All(r.Installed!.Items, i => Assert.Equal("installed", i.State));
        }
    }

    [Fact]
    public async Task Not_enrolled_is_an_error() => await Assert.ThrowsAsync<InvalidOperationException>(async () => { var (_, _, h) = await Sync(false, false, enrolled: false); h.Dispose(); });

    [Fact]
    public void Credentials_round_trip_and_clear()
    {
        using var h = new Harness();
        FleetCredentials.Save(h.Store, new EnrollRes(Guid.NewGuid().ToString(), "secret-token", "Acme", "broad"), false);
        Assert.Equal("secret-token", FleetCredentials.Load(h.Store)!.Value.Token);
        var stored = h.Store.GetSetting(FleetCredentials.TokenKey)!;
        if (OperatingSystem.IsWindows()) { Assert.StartsWith("dpapi:", stored); Assert.DoesNotContain("secret-token", stored); }
        else Assert.StartsWith("plain:", stored);
        FleetCredentials.Clear(h.Store);
        Assert.Null(FleetCredentials.Load(h.Store));
    }
}

public class FleetSecurityTests
{
    [Fact]
    public async Task Each_sync_rotates_the_device_token_and_uses_only_the_new_one()
    {
        var h = new Harness();
        using (h)
        {
            var api = new FakeFleet(h.Signer, new FleetDesired("Acme", "pilot", null, [], false));
            FleetCredentials.Save(h.Store, await api.EnrollAsync(new EnrollReq(new string('a', 32), "PC")), false);
            var first = FleetCredentials.Load(h.Store)!.Value.Token;
            await new FleetSync(h.WinGet, api, h.Status, h.Store, h.Signer.Keys) { Now = () => TestSigner.Now, RequireWindows = false }.RunAsync();
            var stored = FleetCredentials.Load(h.Store)!.Value.Token;
            Assert.NotEqual(first, stored); Assert.StartsWith("rot-", stored);
            Assert.Equal([first, stored], api.TokensSeen); // rotate with the old token, then everything else with the new one
        }
    }

    [Theory]
    [InlineData("Evil.Tool", "1.0.0")]   // not in the policy at all
    [InlineData("7zip.7zip", "1.0.0")]   // in the policy, but not the approved version
    public async Task A_signed_device_plan_outside_the_policy_is_refused_before_any_install(string src, string version)
    {
        var h = new Harness();
        using (h)
        {
            h.WinGet.Installed["7zip.7zip"] = "23.01";
            var api = new FakeFleet(h.Signer, new FleetDesired("Acme", "pilot", 3, [new DesiredItem(Guid.NewGuid().ToString(), "7zip.7zip", "7-Zip", "24.09")], true))
                { Override = [TestSigner.Item("7zip.7zip", "24.09"), TestSigner.Item(src, version)] };
            FleetCredentials.Save(h.Store, await api.EnrollAsync(new EnrollReq(new string('a', 32), "PC")), true);
            var sync = new FleetSync(h.WinGet, api, h.Status, h.Store, h.Signer.Keys) { Now = () => TestSigner.Now, RequireWindows = false };
            await Assert.ThrowsAsync<Ddotshub.Engine.Crypto.PlanRejected>(() => sync.RunAsync());
            Assert.Empty(h.WinGet.InstallCalls);
        }
    }

    [Theory]
    [InlineData("https://ddotshub.com", true)]
    [InlineData("http://localhost:3411", true)]
    [InlineData("http://127.0.0.1:3411/", true)]
    [InlineData("http://ddotshub.com", false)]
    [InlineData("https://user:pw@ddotshub.com", false)]
    [InlineData("ftp://ddotshub.com", false)]
    [InlineData("ddotshub.com", false)]
    public void Tokens_only_travel_over_https_or_loopback(string url, bool ok)
    {
        if (ok) Assert.NotNull(Ddotshub.Engine.Api.DdhApi.SafeBase(url));
        else Assert.Throws<ArgumentException>(() => Ddotshub.Engine.Api.DdhApi.SafeBase(url));
    }
}
