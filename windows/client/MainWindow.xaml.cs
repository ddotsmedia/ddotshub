using Ddotshub.Client.Pages;
using Microsoft.UI.Xaml;

namespace Ddotshub.Client;

/// <summary>Open plan → Review &amp; consent → Progress → Results, plus App updates and Settings. All logic lives in Ddotshub.Engine.</summary>
public sealed partial class MainWindow : Window
{
    public Session Session { get; } = new();
    public MainWindow(string? launchArg)
    {
        InitializeComponent();
        AppWindow.Resize(new Windows.Graphics.SizeInt32(900, 680));
        Session.LaunchArg = launchArg; // .ddplan path or ddotshub://plan/<id>?t=<token>
        Nav.Content = new OpenPlanPage(this);
    }
    public void Show(UIElement page) => Nav.Content = page;
}
