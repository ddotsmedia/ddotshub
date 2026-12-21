using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Ddotshub.Engine.Contracts;

namespace Ddotshub.Engine.Crypto;

/// <summary>Verifies the signed client-release manifest from GET /v1/client/latest with the same embedded keys as plans.</summary>
public static partial class ClientReleaseVerifier
{
    [GeneratedRegex("^[a-f0-9]{64}$")] private static partial Regex Hex64();
    [GeneratedRegex(@"^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$")] private static partial Regex SemVer();

    public static ClientReleasePayload Verify(SignedPlan sp, IReadOnlyDictionary<string, ECDsa> keys)
    {
        var bytes = PlanVerifier.VerifiedBytes(sp, keys);
        ClientReleasePayload p;
        try { p = JsonSerializer.Deserialize(bytes, ContractsJson.Default.ClientReleasePayload) ?? throw new PlanRejected("empty manifest"); }
        catch (JsonException) { throw new PlanRejected("malformed manifest"); }
        if (p.V != 1 || p.Kind != "client-release") throw new PlanRejected("not a client release manifest"); // a signed plan can't pose as one
        if (p.KeyId != sp.KeyId) throw new PlanRejected("key mismatch");
        if (!ClientChannelValues.All.Contains(p.Channel) || p.Version is null || !SemVer().IsMatch(p.Version)) throw new PlanRejected("bad manifest");
        if (!Uri.TryCreate(p.Url, UriKind.Absolute, out var u) || u.Scheme != Uri.UriSchemeHttps || p.Sha256 is null || !Hex64().IsMatch(p.Sha256))
            throw new PlanRejected("bad manifest");
        return p;
    }
}
