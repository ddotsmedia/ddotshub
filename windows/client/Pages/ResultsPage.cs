using Ddotshub.Engine.Contracts;
using Microsoft.UI.Xaml.Controls;

namespace Ddotshub.Client.Pages;

public sealed partial class ResultsPage : Page
{
    public ResultsPage(MainWindow w, RunReport report)
    {
        var list = new ListView { SelectionMode = ListViewSelectionMode.None };
        foreach (var i in report.Items) list.Items.Add(Ui.P($"{i.SourceId}: {i.State}{(i.DetectedVersion is { } v ? $" ({v})" : "")} · {i.Reason}"));
        Content = Ui.Stack(Ui.H("Results"),
            Ui.P($"Run {report.RunId}. Failed, unconfirmed and cancelled items can be retried; installed items are left untouched."),
            list, Ui.Btn("Open another plan", (_, _) => w.Show(new OpenPlanPage(w))));
    }
}
