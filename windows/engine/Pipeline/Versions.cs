namespace Ddotshub.Engine.Pipeline;

/// <summary>Numeric-aware dotted version compare, mirroring apps/api/src/lib/winget-manifests.ts.</summary>
public static class Versions
{
    public static int Compare(string a, string b)
    {
        var pa = a.Split('.', '-', '+'); var pb = b.Split('.', '-', '+');
        for (var i = 0; i < Math.Max(pa.Length, pb.Length); i++)
        {
            var x = i < pa.Length ? pa[i] : "0"; var y = i < pb.Length ? pb[i] : "0";
            if (long.TryParse(x, out var nx) && long.TryParse(y, out var ny)) { if (nx != ny) return nx.CompareTo(ny); }
            else if (x != y) return string.CompareOrdinal(x, y);
        }
        return 0;
    }
}
