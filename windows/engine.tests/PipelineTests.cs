using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Pipeline;
using Ddotshub.Engine.State;
using Ddotshub.Engine.WinGet;

namespace Ddotshub.Engine.Tests;

public class PipelineTests
{
    private static string StateOf(RunReport r, string sourceId) => r.Items.Single(i => i.SourceId == sourceId).State;

    [Fact]
    public async Task Three_app_proof_installed_current_blocked_then_retry_leaves_them_untouched()
    {
        using var h = new Harness();
        h.WinGet.Installed["Notepad++.Notepad++"] = "8.7.0";
        var plan = h.Signer.Sign(TestSigner.Item("7zip.7zip", "24.09"), TestSigner.Item("Notepad++.Notepad++", "8.7.0"), TestSigner.Item("Ddotshub.Unavailable.Simulated", "1.0.0"));
        var r = await h.Runner().RunAsync(plan);
        Assert.Equal("installed", StateOf(r, "7zip.7zip"));
        Assert.Equal("current", StateOf(r, "Notepad++.Notepad++"));
        Assert.Equal("blocked", StateOf(r, "Ddotshub.Unavailable.Simulated"));
        Assert.All(r.Items, i => Assert.Equal("simulated", i.Evidence));
        Assert.Equal(["7zip.7zip"], h.WinGet.InstallCalls);

        var retry = await h.Runner().RetryAsync(r.RunId);
        Assert.Equal(["7zip.7zip"], h.WinGet.InstallCalls); // nothing re-installed
        Assert.Equal(r.Items.Select(i => i.State), retry.Items.Select(i => i.State));
    }

    [Fact]
    public async Task Newer_installed_version_is_current_and_never_downgraded()
    {
        using var h = new Harness();
        h.WinGet.Installed["Git.Git"] = "2.50.0";
        var r = await h.Runner().RunAsync(h.Signer.Sign(TestSigner.Item("Git.Git", "2.47.1")));
        Assert.Equal("current", r.Items[0].State);
        Assert.Contains("never downgrade", r.Items[0].Reason);
        Assert.Empty(h.WinGet.InstallCalls);
    }

    [Theory]
    [InlineData(ReturnCodes.RebootRequiredToFinish, "restart_pending")]
    [InlineData(ReturnCodes.RebootInitiated, "restart_pending")]
    [InlineData(ReturnCodes.InstallCancelledByUser, "cancelled")]
    [InlineData(ReturnCodes.InstallerHashMismatch, "failed")]
    [InlineData(ReturnCodes.InstallDiskFull, "failed")]
    [InlineData(ReturnCodes.InstallDowngrade, "current")]
    public async Task Exit_codes_map_to_states(int code, string expected)
    {
        using var h = new Harness();
        h.WinGet.Outcomes["Pkg.A"] = (code, null);
        var r = await h.Runner().RunAsync(h.Signer.Sign(TestSigner.Item("Pkg.A")));
        Assert.Equal(expected, r.Items[0].State);
        Assert.Equal(code, r.Items[0].ExitCode);
    }

    [Fact]
    public async Task Zero_exit_but_not_detected_is_unconfirmed_and_retry_reattempts_only_that()
    {
        using var h = new Harness();
        h.WinGet.Outcomes["Pkg.Ghost"] = (0, null);
        var r = await h.Runner().RunAsync(h.Signer.Sign(TestSigner.Item("Pkg.Ghost"), TestSigner.Item("Pkg.Ok")));
        Assert.Equal("unconfirmed", StateOf(r, "Pkg.Ghost"));
        Assert.Equal("installed", StateOf(r, "Pkg.Ok"));

        h.WinGet.Outcomes["Pkg.Ghost"] = (0, "1.0.0");
        h.WinGet.InstallCalls.Clear();
        var retry = await h.Runner().RetryAsync(r.RunId);
        Assert.Equal(["Pkg.Ghost"], h.WinGet.InstallCalls);
        Assert.Equal("installed", StateOf(retry, "Pkg.Ghost"));
        Assert.Equal("installed", StateOf(retry, "Pkg.Ok"));
    }

    [Fact]
    public async Task Failed_and_cancelled_are_retried_blocked_and_restart_pending_are_not()
    {
        using var h = new Harness();
        h.WinGet.Outcomes["Pkg.Fail"] = (ReturnCodes.InstallPackageInUse, null);
        h.WinGet.Outcomes["Pkg.Cancel"] = (ReturnCodes.InstallCancelledByUser, null);
        h.WinGet.Outcomes["Pkg.Reboot"] = (ReturnCodes.RebootRequiredToFinish, "1.0.0");
        var r = await h.Runner().RunAsync(h.Signer.Sign(TestSigner.Item("Pkg.Fail"), TestSigner.Item("Pkg.Cancel"), TestSigner.Item("Pkg.Reboot"), TestSigner.Item("Ddotshub.Unavailable.X")));
        h.WinGet.InstallCalls.Clear(); h.WinGet.Outcomes.Clear();
        var retry = await h.Runner().RetryAsync(r.RunId);
        Assert.Equal(["Pkg.Fail", "Pkg.Cancel"], h.WinGet.InstallCalls);
        Assert.Equal("restart_pending", StateOf(retry, "Pkg.Reboot"));
        Assert.Equal("blocked", StateOf(retry, "Ddotshub.Unavailable.X"));
    }

    [Fact]
    public async Task Withdrawn_by_service_or_in_plan_is_blocked()
    {
        using var h = new Harness();
        var live = TestSigner.Item("Pkg.LiveWithdrawn");
        h.Status.Overrides[live.Variant.Id] = "withdrawn";
        var r = await h.Runner().RunAsync(h.Signer.Sign(live, TestSigner.Item("Pkg.PlanWithdrawn", approval: "withdrawn"), TestSigner.Item("Pkg.Fine")));
        Assert.Equal("blocked", StateOf(r, "Pkg.LiveWithdrawn"));
        Assert.Equal("blocked", StateOf(r, "Pkg.PlanWithdrawn"));
        Assert.Equal("installed", StateOf(r, "Pkg.Fine"));
    }

    [Fact]
    public async Task Unreachable_service_blocks_every_item()
    {
        using var h = new Harness();
        h.Status.Unreachable = true;
        var r = await h.Runner().RunAsync(h.Signer.Sign(TestSigner.Item("Pkg.A"), TestSigner.Item("Pkg.B")));
        Assert.All(r.Items, i => { Assert.Equal("blocked", i.State); Assert.Contains("cannot confirm withdrawal status", i.Reason); });
        Assert.Empty(h.WinGet.InstallCalls);
    }

    [Fact]
    public async Task Missing_winget_blocks_with_recovery_steps()
    {
        using var h = new Harness();
        h.WinGet.Missing = true;
        var r = await h.Runner().RunAsync(h.Signer.Sign(TestSigner.Item("Pkg.A")));
        Assert.Equal("blocked", r.Items[0].State);
        Assert.Contains("App Installer", r.Items[0].Reason);
    }

    [Fact]
    public async Task No_consent_means_nothing_runs_or_is_stored()
    {
        using var h = new Harness();
        await Assert.ThrowsAsync<ConsentRequired>(() => h.Runner(consent: false).RunAsync(h.Signer.Sign(TestSigner.Item("Pkg.A"))));
        Assert.Empty(h.WinGet.InstallCalls);
        Assert.Empty(h.Store.UnfinishedRuns());
    }

    [Fact]
    public async Task Interrupted_run_is_reconciled_on_next_start()
    {
        using var h = new Harness();
        var item = TestSigner.Item("Pkg.Half", "2.0.0");
        var other = TestSigner.Item("Pkg.NotStarted");
        var json = h.Signer.Sign(item, other);
        // Simulate a crash: run started, Pkg.Half marked installing, then the process died.
        h.Store.StartRun("run-crashed", "plan", json, TestSigner.Now);
        h.Store.Upsert(new StoredItem("run-crashed", item.PackageId, "Pkg.Half", StateStore.Installing, null, null, "", "simulated", TestSigner.Now));
        h.Store.Upsert(new StoredItem("run-crashed", other.PackageId, "Pkg.NotStarted", StateStore.Pending, null, null, "", "simulated", TestSigner.Now));
        h.WinGet.Installed["Pkg.Half"] = "2.0.0"; // the installer had actually finished

        Assert.Equal(1, await h.Runner().ReconcileAsync());
        var items = h.Store.Items("run-crashed").ToDictionary(i => i.SourceId);
        Assert.Equal("installed", items["Pkg.Half"].State);
        Assert.Equal("cancelled", items["Pkg.NotStarted"].State);
        Assert.Empty(h.Store.UnfinishedRuns());

        var retry = await h.Runner().RetryAsync("run-crashed");
        Assert.Equal(["Pkg.NotStarted"], h.WinGet.InstallCalls);
        Assert.All(retry.Items, i => Assert.Equal("installed", i.State));
    }

    [Fact]
    public void Versions_compare_numerically()
    {
        Assert.True(Versions.Compare("8.10.0", "8.9.9") > 0);
        Assert.Equal(0, Versions.Compare("24.09", "24.09.0"));
        Assert.True(Versions.Compare("1.2", "1.10") < 0);
    }

    [Fact]
    public void Redactor_strips_tokens_and_profile()
    {
        var profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var s = Logging.RedactingFormatter.Redact($"Bearer abcdefghijklmnopqrstuvwxyz012345 at {profile}/x ?t=abcdefghijklmnopqrstuvwxyz");
        Assert.DoesNotContain("abcdefghijklmnop", s);
        if (profile.Length > 3) Assert.DoesNotContain(profile, s);
    }
}
