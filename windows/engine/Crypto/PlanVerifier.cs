using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Ddotshub.Engine.Contracts;

namespace Ddotshub.Engine.Crypto;

public sealed class PlanRejected(string reason) : Exception(reason);

public static partial class SourceId
{
    [GeneratedRegex("^[A-Za-z0-9.+_-]{1,128}$")] private static partial Regex Pattern();
    /// <summary>WinGet PackageIdentifier only: never a path, URL or shell fragment.</summary>
    public static bool IsValid(string? id) => id is not null && Pattern().IsMatch(id) && !id.Contains("..");
}

public static class PlanVerifier
{
    /// <summary>Verifies the ECDSA P-256 signature over the exact payload bytes BEFORE parsing, then expiry and item shape.</summary>
    public static PlanPayload Verify(SignedPlan sp, IReadOnlyDictionary<string, ECDsa> keys, DateTimeOffset now)
    {
        var bytes = VerifiedBytes(sp, keys);
        PlanPayload p;
        try { p = JsonSerializer.Deserialize(bytes, ContractsJson.Default.PlanPayload) ?? throw new PlanRejected("empty plan"); }
        catch (JsonException) { throw new PlanRejected("malformed plan"); }
        if (p.V != 1) throw new PlanRejected("unsupported plan version");
        if (p.KeyId != sp.KeyId || now > p.ExpiresAt) throw new PlanRejected("expired or key mismatch");
        if (p.Items is null || p.Items.Count is < 1 or > 50) throw new PlanRejected("bad item count");
        foreach (var i in p.Items)
            if (i.Variant is null || i.Variant.Source != "winget" || !SourceId.IsValid(i.Variant.SourceId) || !ScopeValues.All.Contains(i.Variant.Scope) || !ArchValues.All.Contains(i.Variant.Arch))
                throw new PlanRejected("bad item");
        return p;
    }

    /// <summary>Checks the ECDSA P-256 signature of any signed envelope (plans and client-release manifests) and returns the signed bytes.</summary>
    internal static byte[] VerifiedBytes(SignedPlan sp, IReadOnlyDictionary<string, ECDsa> keys)
    {
        if (!keys.TryGetValue(sp.KeyId, out var key)) throw new PlanRejected("unknown key");
        byte[] bytes, sig;
        try { bytes = Convert.FromBase64String(sp.Payload); sig = Convert.FromBase64String(sp.Sig); }
        catch (FormatException) { throw new PlanRejected("malformed plan"); }
        if (!key.VerifyData(bytes, sig, HashAlgorithmName.SHA256)) // IEEE P1363 is the .NET default
            throw new PlanRejected("bad signature");
        return bytes;
    }

    public static SignedPlan Read(string json) =>
        JsonSerializer.Deserialize(json, ContractsJson.Default.SignedPlan) ?? throw new PlanRejected("malformed plan file");
}

public static class KeyStore
{
    /// <summary>Public keys compiled into the engine (Crypto/keys/*.pem). Plans signed by any other key are rejected.</summary>
    public static IReadOnlyDictionary<string, ECDsa> Embedded()
    {
        var asm = Assembly.GetExecutingAssembly();
        var keys = new Dictionary<string, ECDsa>();
        foreach (var name in asm.GetManifestResourceNames().Where(n => n.StartsWith("ddotshub.keys.")))
        {
            using var s = asm.GetManifestResourceStream(name)!;
            using var r = new StreamReader(s);
            keys[name["ddotshub.keys.".Length..]] = FromPem(r.ReadToEnd());
        }
        return keys;
    }

    public static ECDsa FromPem(string pem)
    {
        var k = ECDsa.Create();
        k.ImportFromPem(pem);
        if (k.KeySize != 256) throw new CryptographicException("plan keys must be P-256");
        return k;
    }
}
