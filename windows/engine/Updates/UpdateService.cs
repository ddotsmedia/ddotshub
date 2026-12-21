using System.Reflection;
using System.Security.Cryptography;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Crypto;
using Ddotshub.Engine.Pipeline;
using Ddotshub.Engine.WinGet;

namespace Ddotshub.Engine.Updates;

public interface IUpdatesApi
{
    Task<UpdateCheckRes> CheckUpdatesAsync(UpdateCheckReq req, CancellationToken ct = default);
    /// <summary>Null when the server has no client release for the channel.</summary>
    Task<SignedPlan?> GetClientReleaseAsync(string channel, CancellationToken ct = default);
}

public sealed record ClientUpdate(ClientReleasePayload Release, bool IsNewer);

/// <summary>Manual update checks. They only report; installing an app update goes through a new signed plan and the usual consent.</summary>
public static class UpdateService
{
    public const int MaxItems = 500;

    /// <summary>The only data sent: WinGet ids and versions from the local inventory. Anything that isn't a plain WinGet id is dropped.</summary>
    public static IReadOnlyList<InstalledItem> ToInstalled(Inventory inv) => inv.Versions
        .Where(kv => SourceId.IsValid(kv.Key) && kv.Value is { Length: > 0 and <= 64 })
        .OrderBy(kv => kv.Key, StringComparer.OrdinalIgnoreCase).Take(MaxItems)
        .Select(kv => new InstalledItem(kv.Key, kv.Value)).ToList();

    public static async Task<UpdateCheckRes> CheckAppsAsync(IWinGet wg, IUpdatesApi api, CancellationToken ct = default)
    {
        var items = ToInstalled(await wg.ExportAsync(ct));
        if (items.Count == 0) return new UpdateCheckRes(DateTimeOffset.UtcNow, []);
        return await api.CheckUpdatesAsync(new UpdateCheckReq(items), ct);
    }

    public static async Task<ClientUpdate?> CheckClientAsync(IUpdatesApi api, IReadOnlyDictionary<string, ECDsa> keys, string currentVersion, string channel, CancellationToken ct = default)
    {
        if (!ClientChannelValues.All.Contains(channel)) throw new ArgumentException("unknown channel", nameof(channel));
        var sp = await api.GetClientReleaseAsync(channel, ct);
        if (sp is null) return null;
        var rel = ClientReleaseVerifier.Verify(sp, keys);
        return new ClientUpdate(rel, Versions.Compare(Core(rel.Version), Core(currentVersion)) > 0 || (Core(rel.Version) == Core(currentVersion) && Pre(currentVersion) && !Pre(rel.Version)));
    }

    /// <summary>Downloads the build named in a verified manifest and keeps it only if its SHA-256 matches. Never runs it.</summary>
    public static async Task<string> DownloadAsync(HttpClient http, ClientReleasePayload rel, string dir, CancellationToken ct = default)
    {
        var uri = new Uri(rel.Url);
        if (uri.Scheme != Uri.UriSchemeHttps) throw new PlanRejected("download must be https");
        Directory.CreateDirectory(dir);
        var name = Path.GetFileName(uri.AbsolutePath);
        if (string.IsNullOrEmpty(name) || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) name = $"ddotshub-{rel.Version}.zip";
        var path = Path.Combine(dir, name);
        var tmp = path + ".part";
        using (var res = await http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, ct))
        {
            res.EnsureSuccessStatusCode();
            await using var src = await res.Content.ReadAsStreamAsync(ct);
            await using var dst = File.Create(tmp);
            await src.CopyToAsync(dst, ct);
        }
        string actual;
        await using (var f = File.OpenRead(tmp)) actual = Convert.ToHexStringLower(await SHA256.HashDataAsync(f, ct));
        if (actual != rel.Sha256) { File.Delete(tmp); throw new PlanRejected("downloaded file does not match the signed SHA-256; deleted"); }
        File.Move(tmp, path, overwrite: true);
        return path;
    }

    /// <summary>Version of the running build (assembly informational version without the +commit suffix).</summary>
    public static string CurrentVersion(Assembly? asm = null)
    {
        asm ??= Assembly.GetEntryAssembly() ?? Assembly.GetExecutingAssembly();
        var v = asm.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? asm.GetName().Version?.ToString(3) ?? "0.0.0";
        return v.Split('+')[0];
    }

    private static string Core(string v) => v.Split('-')[0];
    private static bool Pre(string v) => v.Contains('-');
}
