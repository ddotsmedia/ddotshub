using System.Text.Json;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Crypto;

namespace Ddotshub.Engine.Tests;

public class PlanVerifierTests
{
    // Fixtures are shared with packages/contracts and signed by the TS signer (Node crypto, ieee-p1363).
    private static readonly IReadOnlyDictionary<string, System.Security.Cryptography.ECDsa> FixtureKeys =
        new Dictionary<string, System.Security.Cryptography.ECDsa> { ["ddh-test"] = KeyStore.FromPem(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fixtures", "test-key.public.pem"))) };
    private static readonly DateTimeOffset FixtureNow = new(2026, 1, 1, 12, 0, 0, TimeSpan.Zero);
    private static SignedPlan Fx(string n) => PlanVerifier.Read(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fixtures", n)));

    [Fact] public void Valid_fixture_signed_by_node_verifies() => Assert.Single(PlanVerifier.Verify(Fx("plan.valid.json"), FixtureKeys, FixtureNow).Items);
    [Fact] public void Tampered_is_rejected() => Assert.Equal("bad signature", Assert.Throws<PlanRejected>(() => PlanVerifier.Verify(Fx("plan.tampered.json"), FixtureKeys, FixtureNow)).Message);
    [Fact] public void Expired_is_rejected() => Assert.Contains("expired", Assert.Throws<PlanRejected>(() => PlanVerifier.Verify(Fx("plan.expired.json"), FixtureKeys, FixtureNow)).Message);
    [Fact] public void Unknown_key_is_rejected() => Assert.Equal("unknown key", Assert.Throws<PlanRejected>(() => PlanVerifier.Verify(Fx("plan.valid.json"), new Dictionary<string, System.Security.Cryptography.ECDsa>(), FixtureNow)).Message);
    [Fact] public void Bad_source_id_is_rejected() => Assert.Equal("bad item", Assert.Throws<PlanRejected>(() => PlanVerifier.Verify(Fx("plan.badsource.json"), FixtureKeys, FixtureNow)).Message);
    [Fact] public void Withdrawn_fixture_verifies_but_carries_withdrawn_state() => Assert.Equal("withdrawn", PlanVerifier.Verify(Fx("plan.withdrawn.json"), FixtureKeys, FixtureNow).Items[0].Variant.Approval);

    [Fact]
    public void Key_id_swap_is_rejected()
    {
        var sp = Fx("plan.valid.json") with { KeyId = "ddh-other" };
        var keys = new Dictionary<string, System.Security.Cryptography.ECDsa>(FixtureKeys) { ["ddh-other"] = FixtureKeys["ddh-test"] };
        Assert.Contains("key mismatch", Assert.Throws<PlanRejected>(() => PlanVerifier.Verify(sp, keys, FixtureNow)).Message);
    }

    [Theory]
    [InlineData("7zip.7zip", true)] [InlineData("Notepad++.Notepad++", true)] [InlineData("Adobe.Acrobat.Reader.64-bit", true)]
    [InlineData("..\\evil", false)] [InlineData("C:\\x.exe", false)] [InlineData("https://x.y/z", false)] [InlineData("a b", false)] [InlineData("a;calc", false)] [InlineData("", false)]
    public void Source_id_rules(string id, bool ok) => Assert.Equal(ok, SourceId.IsValid(id));

    [Fact]
    public void Install_args_are_exact_and_never_force()
    {
        var args = WinGet.WinGetCli.InstallArgs("7zip.7zip", "24.09", "machine");
        Assert.Equal(["install", "--id", "7zip.7zip", "--exact", "--version", "24.09", "--source", "winget", "--scope", "machine", "--silent",
            "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity"], args);
        Assert.DoesNotContain("--force", args); Assert.DoesNotContain("--ignore-security-hash", args);
    }

    [Fact]
    public void Export_parser_reads_ids_and_versions()
    {
        var inv = WinGet.WinGetCli.ParseExport("""{"Sources":[{"Packages":[{"PackageIdentifier":"7zip.7zip","Version":"24.09"}],"SourceDetails":{}}]}""");
        Assert.Equal("24.09", inv.VersionOf("7ZIP.7zip"));
    }
}
