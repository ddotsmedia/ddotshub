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
            list,
            Ui.P(w.Session.IsTechnicianJob ? (w.Session.JobResultsSent ? "Results were sent to your technician for the job report." : "Results could not be sent to your technician (the job may have been handed over or revoked).") : ""),
            Ui.P(w.Session.LastReportSent ? "An anonymous result report was sent (package id, version, result and error code)." : "No result report was sent. You can turn anonymous reports on in Settings."),
            Ui.Btn("Open another plan", (_, _) => w.Show(new OpenPlanPage(w))));
    }
}
