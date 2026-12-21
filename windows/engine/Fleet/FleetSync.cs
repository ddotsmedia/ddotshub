using System.Security.Cryptography;
using System.Text;
using Ddotshub.Engine.Api;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Crypto;
using Ddotshub.Engine.Pipeline;
using Ddotshub.Engine.State;
using Ddotshub.Engine.Updates;
using Ddotshub.Engine.WinGet;

namespace Ddotshub.Engine.Fleet;

public interface IFleetApi
{
    Task<EnrollRes> EnrollAsync(EnrollReq req, CancellationToken ct = default);
    /// <summary>New device token; the current one stays valid on the server only until the new one is first used.</summary>
    Task<string> RotateAsync(string deviceToken, CancellationToken ct = default);
    Task<FleetDesired> DesiredAsync(string deviceToken, CancellationToken ct = default);
    Task ReportAsync(string deviceToken, DeviceReport report, CancellationToken ct = default);
    /// <summary>Signed plan JSON for this device; the server refuses unless remote installs are enabled.</summary>
    Task<string> DevicePlanAsync(string deviceToken, CancellationToken ct = default);
}

/// <summary>Enrollment state in state.db. The device token is DPAPI-protected on Windows (machine scope, so a SYSTEM task can read it).</summary>
public static class FleetCredentials
{
    public const string IdKey = "fleet.deviceId", TokenKey = "fleet.token", OrgKey = "fleet.org", AllowKey = "fleet.allowRemoteInstall", ApiKey = "fleet.api";
    private static readonly byte[] Entropy = "ddotshub.fleet.v1"u8.ToArray();

    public static void Save(StateStore s, EnrollRes r, bool allowRemoteInstall)
    {
        s.SetSetting(IdKey, r.DeviceId); s.SetSetting(OrgKey, r.OrgName); s.SetSetting(TokenKey, Protect(r.DeviceToken));
        s.SetSetting(AllowKey, allowRemoteInstall ? "on" : "off");
    }
    public static (string DeviceId, string Token, bool AllowRemote)? Load(StateStore s) =>
        s.GetSetting(IdKey) is { Length: > 0 } id && s.GetSetting(TokenKey) is { Length: > 0 } t ? (id, Unprotect(t), s.GetSetting(AllowKey) == "on") : null;
    public static void SaveToken(StateStore s, string token) => s.SetSetting(TokenKey, Protect(token));
    public static void Clear(StateStore s) { foreach (var k in new[] { IdKey, TokenKey, OrgKey, AllowKey, ApiKey }) s.SetSetting(k, ""); }

    private static string Protect(string v) => OperatingSystem.IsWindows()
        ? "dpapi:" + Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(v), Entropy, DataProtectionScope.LocalMachine))
        : "plain:" + v; // dev/test hosts only; shipped builds run on Windows
    private static string Unprotect(string v) => v.StartsWith("dpapi:") && OperatingSystem.IsWindows()
        ? Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(v[6..]), Entropy, DataProtectionScope.LocalMachine))
        : v.StartsWith("plain:") ? v[6..] : throw new CryptographicException("device token cannot be read on this host");
}

public sealed record FleetResult(string OrgName, int? PolicyRev, int Missing, int Outdated, int Ok, bool RemoteInstall, RunReport? Installed);

/// <summary>
/// One fleet sync: report inventory, read the desired policy, report compliance. Installs only when the server says remote installs
/// are on (server flag + org setting, off until the security review) AND this device opted in at enrollment. Every install still goes
/// through a signed plan with the normal signature, expiry, withdrawal, revocation and no-downgrade checks.
/// </summary>
public sealed class FleetSync(IWinGet wg, IFleetApi api, IReleaseStatusClient status, StateStore store, IReadOnlyDictionary<string, ECDsa> keys)
{
    public Func<DateTimeOffset> Now { get; init; } = () => DateTimeOffset.UtcNow;
    public bool RequireWindows { get; init; } = true;

    public async Task<FleetResult> RunAsync(CancellationToken ct = default)
    {
        var loaded = FleetCredentials.Load(store) ?? throw new InvalidOperationException("this PC is not enrolled; run `ddotshub-engine enroll --token …` first");
        // Rotate first and use the new token at once: that retires the old one on the server, so a copied token goes stale.
        var fresh = await api.RotateAsync(loaded.Token, ct);
        FleetCredentials.SaveToken(store, fresh);
        var cred = loaded with { Token = fresh };
        var inv = await wg.ExportAsync(ct);
        var items = UpdateService.ToInstalled(inv);
        await api.ReportAsync(cred.Token, new DeviceReport(items, null), ct);
        var want = await api.DesiredAsync(cred.Token, ct);
        int missing = 0, outdated = 0, ok = 0;
        foreach (var d in want.Items)
        {
            var have = inv.VersionOf(d.SourceId);
            if (have is null) missing++;
            else if (d.Version is { } v && Versions.Compare(have, v) < 0) outdated++;
            else ok++;
        }
        RunReport? report = null;
        if (want.RemoteInstall && cred.AllowRemote && missing + outdated > 0)
        {
            var json = await api.DevicePlanAsync(cred.Token, ct);
            EnsureWithinPolicy(PlanVerifier.Verify(PlanVerifier.Read(json), keys, Now()), want);
            report = await new PlanRunner(new EngineOptions(wg, status, store, keys) { Consent = true, RequireWindows = RequireWindows, Now = Now }).RunAsync(json, ct);
            await api.ReportAsync(cred.Token, new DeviceReport(UpdateService.ToInstalled(await wg.ExportAsync(ct)), report), ct);
        }
        return new FleetResult(want.OrgName, want.PolicyRev, missing, outdated, ok, want.RemoteInstall && cred.AllowRemote, report);
    }

    /// <summary>
    /// Defence in depth: an unattended device plan may only install the exact package versions the approved org policy asks for.
    /// A plan signed by the server but containing anything else (a server bug or a stolen signing key) is refused before any install.
    /// </summary>
    internal static void EnsureWithinPolicy(PlanPayload plan, FleetDesired want)
    {
        var allowed = want.Items.Where(i => i.Version is not null).ToDictionary(i => i.SourceId, i => i.Version!, StringComparer.OrdinalIgnoreCase);
        foreach (var i in plan.Items)
            if (!allowed.TryGetValue(i.Variant.SourceId, out var v) || !string.Equals(v, i.Variant.Version, StringComparison.Ordinal))
                throw new PlanRejected($"device plan contains {i.Variant.SourceId} {i.Variant.Version}, which the approved policy does not ask for");
    }
}
