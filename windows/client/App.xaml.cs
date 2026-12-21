using Microsoft.UI.Xaml;

namespace Ddotshub.Client;

public partial class App : Application
{
    public static MainWindow? Window { get; private set; }
    public App() => InitializeComponent();
    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        Window = new MainWindow(Environment.GetCommandLineArgs().Skip(1).FirstOrDefault());
        Window.Activate();
    }
}
