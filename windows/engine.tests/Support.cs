using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Ddotshub.Engine.Api;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Crypto;
using Ddotshub.Engine.Pipeline;
using Ddotshub.Engine.State;
using Ddotshub.Engine.WinGet;

namespace Ddotshub.Engine.Tests;

public sealed class FakeStatus : IReleaseStatusClient
{
    public bool Unreachable { get; set; }
    public Dictionary<string, string> Overrides { get; } = new(StringComparer.OrdinalIgnoreCase);
    public Task<IReadOnlyList<ReleaseStatus>> GetAsync(IEnumerable<string> ids, CancellationToken ct = default)
    {
        if (Unreachable) throw new HttpRequestException("unreachable");
        return Task.FromResult<IReadOnlyList<ReleaseStatus>>(ids.Select(i => new ReleaseStatus(null, i, Overrides.GetValueOrDefault(i, "approved"))).ToList());
    }
}

/// <summary>Signs plans with an ephemeral P-256 key, mirroring apps/api/src/lib/signing.ts.</summary>
public sealed class TestSigner : IDisposable
{
    public static readonly DateTimeOffset Now = new(2026, 3, 1, 12, 0, 0, TimeSpan.Zero);
    private readonly ECDsa _key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
    public const string KeyId = "ddh-unit";
    public IReadOnlyDictionary<string, ECDsa> Keys => new Dictionary<string, ECDsa> { [KeyId] = _key };

    public static PlanItem Item(string sourceId, string version = "1.0.0", string approval = "approved", string? variantId = null) => new(
        Guid.NewGuid().ToString(), sourceId, new Variant(variantId ?? Guid.NewGuid().ToString(), "x64", "winget", sourceId, version, "Pub", "machine", null, approval, Now.AddDays(30)),
        null, []);

    public string Sign(params PlanItem[] items) => Sign(new PlanPayload(1, Guid.NewGuid().ToString(), Now.AddHours(-1), Now.AddHours(23), KeyId, items));
    public string Sign(PlanPayload p)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(p, ContractsJson.Default.PlanPayload);
        var sp = new SignedPlan(Convert.ToBase64String(bytes), Convert.ToBase64String(_key.SignData(bytes, HashAlgorithmName.SHA256)), KeyId);
        return JsonSerializer.Serialize(sp, ContractsJson.Default.SignedPlan);
    }
    public void Dispose() => _key.Dispose();
}

public sealed class Harness : IDisposable
{
    public string Dir { get; } = Path.Combine(Path.GetTempPath(), "ddh-tests-" + Guid.NewGuid().ToString("N"));
    public TestSigner Signer { get; } = new();
    public SimulatedWinGet WinGet { get; } = new();
    public FakeStatus Status { get; } = new();
    public StateStore Store { get; }
    public Harness() { Directory.CreateDirectory(Dir); Store = new StateStore(Path.Combine(Dir, "state.db")); }
    public PlanRunner Runner(bool consent = true) => new(new EngineOptions(WinGet, Status, Store, Signer.Keys) { Consent = consent, Now = () => TestSigner.Now });
    public void Dispose() { Store.Dispose(); Signer.Dispose(); Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools(); try { Directory.Delete(Dir, true); } catch { } }
}
