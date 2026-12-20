using Microsoft.UI.Xaml.Controls;

namespace Ddotshub.Client.Pages;

public sealed partial class ReviewPage : Page
{
    public ReviewPage(MainWindow w)
    {
        var plan = w.Session.Plan!;
        var list = new ListView { SelectionMode = ListViewSelectionMode.None };
        foreach (var i in plan.Items)
            list.Items.Add(Ui.P($"{i.Name}  ·  {i.Variant.SourceId} {i.Variant.Version}  ·  {i.Variant.Scope} scope  ·  licence: {i.LicenceUrl ?? "see publisher"}"
                + (i.KnownPrompts.Count > 0 ? $"\n    May prompt: {string.Join(" ", i.KnownPrompts)}" : "")));
        var consent = new CheckBox { Content = "I have reviewed these changes and want ddotshub to install them on this PC." };
        var go = Ui.Btn("Install", (_, _) => w.Show(new ProgressPage(w)), accent: true);
        go.IsEnabled = false;
        consent.Checked += (_, _) => go.IsEnabled = true;
        consent.Unchecked += (_, _) => go.IsEnabled = false;
        Content = Ui.Stack(Ui.H("Review & consent"),
            Ui.P($"This plan expires {plan.ExpiresAt.LocalDateTime:g}. Apps are installed one at a time from the WinGet source at exactly these versions. Nothing is downgraded and your PC is never restarted for you."),
            list, consent, go, Ui.Btn("Back", (_, _) => w.Show(new OpenPlanPage(w))));
    }
}
