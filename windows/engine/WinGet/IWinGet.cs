namespace Ddotshub.Engine.WinGet;

public sealed record Inventory(IReadOnlyDictionary<string, string> Versions)
{
    public string? VersionOf(string id) => Versions.TryGetValue(id, out var v) ? v : null;
    public static readonly Inventory Empty = new(new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase));
}

public sealed record ShowResult(bool Found, int ExitCode);

public interface IWinGet
{
    /// <summary>"live" for the real CLI, "simulated" for scripted outcomes.</summary>
    string Evidence { get; }
    Task<string?> VersionAsync(CancellationToken ct = default);
    Task<Inventory> ExportAsync(CancellationToken ct = default);
    Task<ShowResult> ShowAsync(string id, string version, CancellationToken ct = default);
    Task<int> InstallAsync(string id, string version, string scope, CancellationToken ct = default);
}

/// <summary>
/// WinGet exit codes, copied from https://github.com/microsoft/winget-cli/blob/master/doc/windows/package-manager/winget/returnCodes.md
/// </summary>
public static class ReturnCodes
{
    public const int CtrlSignalReceived = unchecked((int)0x8A150005);       // APPINSTALLER_CLI_ERROR_CTRL_SIGNAL_RECEIVED
    public const int NoApplicableInstaller = unchecked((int)0x8A150010);    // APPINSTALLER_CLI_ERROR_NO_APPLICABLE_INSTALLER
    public const int InstallerHashMismatch = unchecked((int)0x8A150011);    // APPINSTALLER_CLI_ERROR_INSTALLER_HASH_MISMATCH
    public const int NoApplicationsFound = unchecked((int)0x8A150014);      // APPINSTALLER_CLI_ERROR_NO_APPLICATIONS_FOUND
    public const int NoManifestFound = unchecked((int)0x8A150017);          // APPINSTALLER_CLI_ERROR_NO_MANIFEST_FOUND
    public const int PackageAlreadyInstalled = unchecked((int)0x8A150061);  // APPINSTALLER_CLI_ERROR_PACKAGE_ALREADY_INSTALLED
    public const int InstallPackageInUse = unchecked((int)0x8A150101);      // APPINSTALLER_CLI_ERROR_INSTALL_PACKAGE_IN_USE
    public const int InstallDiskFull = unchecked((int)0x8A150105);          // APPINSTALLER_CLI_ERROR_INSTALL_DISK_FULL
    public const int InstallNoNetwork = unchecked((int)0x8A150107);         // APPINSTALLER_CLI_ERROR_INSTALL_NO_NETWORK
    public const int RebootRequiredToFinish = unchecked((int)0x8A150109);   // APPINSTALLER_CLI_ERROR_INSTALL_REBOOT_REQUIRED_TO_FINISH
    public const int RebootRequiredForInstall = unchecked((int)0x8A15010A); // APPINSTALLER_CLI_ERROR_INSTALL_REBOOT_REQUIRED_FOR_INSTALL
    public const int RebootInitiated = unchecked((int)0x8A15010B);          // APPINSTALLER_CLI_ERROR_INSTALL_REBOOT_INITIATED
    public const int InstallCancelledByUser = unchecked((int)0x8A15010C);   // APPINSTALLER_CLI_ERROR_INSTALL_CANCELLED_BY_USER
    public const int InstallDowngrade = unchecked((int)0x8A15010E);         // APPINSTALLER_CLI_ERROR_INSTALL_DOWNGRADE

    public static string Describe(int code) => code switch
    {
        0 => "ok",
        InstallerHashMismatch => "installer hash does not match the manifest",
        NoApplicableInstaller => "no applicable installer for this PC",
        InstallPackageInUse => "application is running; close it and retry",
        InstallDiskFull => "disk full",
        InstallNoNetwork => "no network",
        RebootRequiredForInstall => "restart the PC, then retry",
        _ => $"installer exited with 0x{code:X8}",
    };
}
