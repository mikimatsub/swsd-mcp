using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Collections.Generic;

internal static class SwsdSetup
{
    private const string Title = "SWSD Setup";
    private const string Recovery = "Open the installed SWSD plugin and choose Set up SWSD on this computer. If setup still cannot open, ask IT to repair the installation.";
    private static readonly string[] Scripts = { "Manage-Swsd.ps1", "Common.ps1", "Start-Swsd.ps1", "Initialize-SwsdPowerShell.ps1", @"launcher\SwsdSetup.cs" };
    private static readonly string[] Assets = { "tool-catalog.json", "CHANGELOG.md" };
    private static readonly Regex VersionPattern = new Regex(@"^\d+\.\d+\.\d+$", RegexOptions.CultureInvariant);

    private delegate bool EnumWindowsCallback(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsCallback callback, IntPtr parameter);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetProp(IntPtr window, string name);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] private static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool FlashWindow(IntPtr window, bool invert);
    [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(int processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int MessageBox(IntPtr owner, string text, string title, uint flags);

    [STAThread]
    private static int Main()
    {
        string home = null;
        Mutex startup = null;
        bool ownsStartup = false;
        try
        {
            home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "swsd-mcp");
            string location = AppDomain.CurrentDomain.BaseDirectory;
            // The installer records the resolved per-user home and retains this
            // file alongside the launcher even when that home is deleted.
            string configured = ReadLine(Path.Combine(location, "setup-home.txt"));
            bool unsafeHome = configured != null && (!IsSafePath(configured) ||
                !String.Equals(Path.GetFileName(configured), "swsd-mcp", StringComparison.OrdinalIgnoreCase));
            if (configured != null && !unsafeHome) home = configured;

            string instance = InstanceName(home);
            startup = new Mutex(false, @"Local\" + instance);
            // A concurrent launch must not queue behind a modal error.
            ownsStartup = TryAcquire(startup);
            if (!ownsStartup) return 0;
            using (var dialog = new Mutex(false, ErrorMutexName(instance)))
            {
                if (!TryAcquire(dialog)) return 0;
                dialog.ReleaseMutex();
            }
            if (Activate(instance)) return 0;
            if (unsafeHome) return Report(home, "unsafe-home", Recovery);
            string version;
            string script = ResolveScript(home, location, out version);
            if (script == null)
                return Report(home, "missing-client", "SWSD Setup could not find its files. " + Recovery);
            return Open(home, script, version);
        }
        catch (Exception)
        {
            return Report(home, "launcher-error", "SWSD Setup could not start. " + Recovery);
        }
        finally
        {
            if (ownsStartup) startup.ReleaseMutex();
            if (startup != null) startup.Dispose();
        }
    }

    private static string InstanceName(string home)
    {
        using (var identity = WindowsIdentity.GetCurrent())
        using (var hash = SHA256.Create())
            return "Swsd.Setup." + identity.User.Value + "." +
                BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes((home ?? "").ToUpperInvariant()))).Replace("-", "");
    }

    // Keep this name in sync with the direct PowerShell setup entry point.
    private static string ErrorMutexName(string instance) { return @"Local\" + instance + ".Error"; }

    private static bool TryAcquire(Mutex mutex)
    {
        try { return mutex.WaitOne(0); }
        catch (AbandonedMutexException) { return true; }
    }

    private static bool Activate(string instance)
    {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate(IntPtr window, IntPtr parameter) {
            if (!IsWindowVisible(window) || GetProp(window, instance) == IntPtr.Zero) return true;
            found = window;
            return false;
        }, IntPtr.Zero);
        if (found == IntPtr.Zero) return false;
        if (IsIconic(found)) ShowWindowAsync(found, 9); // SW_RESTORE
        if (!SetForegroundWindow(found)) FlashWindow(found, true);
        return true;
    }

    private static string ResolveScript(string home, string location, out string version)
    {
        version = null;
        string clientRoot = Path.Combine(home, "client");
        if (IsSafePath(clientRoot) && Directory.Exists(clientRoot))
        {
            string active = ReadLine(Path.Combine(clientRoot, "active.txt"));
            if (ParseVersion(active) != null && IsClient(Path.Combine(clientRoot, active), active))
            {
                version = active;
                return Path.Combine(clientRoot, active, Scripts[0]);
            }
            string[] clients;
            try { clients = Directory.GetDirectories(clientRoot); }
            catch (IOException) { clients = new string[0]; }
            catch (UnauthorizedAccessException) { clients = new string[0]; }
            foreach (string path in clients.OrderByDescending(path => ParseVersion(Path.GetFileName(path))))
            {
                string candidate = Path.GetFileName(path);
                if (ParseVersion(candidate) == null || !IsClient(path, candidate)) continue;
                version = candidate;
                return Path.Combine(path, Scripts[0]);
            }
        }

        return ResolveRecordedScript(home, out version) ?? ResolveRecordedScript(location, out version);
    }

    private static string ResolveRecordedScript(string directory, out string version)
    {
        version = null;
        string source = ReadLine(Path.Combine(directory, "plugin-source.txt"));
        if (source == null || !IsSafePath(source) ||
            !String.Equals(Path.GetFileName(source), "scripts", StringComparison.OrdinalIgnoreCase)) return null;
        string package = Path.GetDirectoryName(source);
        string manifest = Path.Combine(package, @".codex-plugin\plugin.json");
        if (!IsSetup(source, package) || !IsFile(manifest)) return null;
        try
        {
            var metadata = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(manifest));
            if ((string)metadata["name"] != "swsd" || ParseVersion((string)metadata["version"]) == null) return null;
            version = (string)metadata["version"];
            return Path.Combine(source, Scripts[0]);
        }
        catch (Exception) { return null; }
    }

    private static Version ParseVersion(string value)
    {
        Version version;
        return value != null && VersionPattern.IsMatch(value) && Version.TryParse(value, out version) ? version : null;
    }

    private static bool IsClient(string path, string version)
    {
        return IsSetup(path, path) && ReadLine(Path.Combine(path, "client-version.txt")) == version;
    }

    private static bool IsSetup(string scripts, string package)
    {
        return Scripts.All(file => IsFile(Path.Combine(scripts, file))) &&
            Assets.All(file => IsFile(Path.Combine(package, "assets", file))) &&
            IsFile(Path.Combine(package, @"runtime\package.json")) &&
            IsFile(Path.Combine(package, @"runtime\package-lock.json"));
    }

    private static string ReadLine(string path)
    {
        if (!IsFile(path)) return null;
        try
        {
            if (new FileInfo(path).Length > 32768) return null;
            return File.ReadAllText(path).TrimEnd('\r', '\n');
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    private static bool IsFile(string path)
    {
        return IsSafePath(path) && File.Exists(path);
    }

    private static bool IsSafePath(string path)
    {
        // Reject device/UNC paths, alternate data streams, relative paths and
        // reparse points in any component. Walk from the volume toward the leaf.
        if (String.IsNullOrEmpty(path) || !Regex.IsMatch(path, @"^[A-Za-z]:\\") || path.IndexOf(':', 2) >= 0) return false;
        try
        {
            if (!String.Equals(path.TrimEnd('\\'), Path.GetFullPath(path).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)) return false;
            string current = path.Substring(0, 3);
            foreach (string part in path.Substring(3).Split(new[] { '\\' }, StringSplitOptions.RemoveEmptyEntries))
            {
                if (part.TrimEnd(' ', '.') != part) return false;
                current = Path.Combine(current, part);
                try { if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) return false; }
                catch (FileNotFoundException) { }
                catch (DirectoryNotFoundException) { }
            }
            return true;
        }
        catch (Exception) { return false; }
    }

    private static int Open(string home, string script, string version)
    {
        string readyName = @"Local\Swsd.Setup.Ready." + Guid.NewGuid().ToString("N");
        using (var ready = new EventWaitHandle(false, EventResetMode.ManualReset, readyName))
        using (var child = new Process())
        {
            child.StartInfo = new ProcessStartInfo {
                FileName = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
                Arguments = "-NoProfile -STA -File \"" + script + "\"",
                WorkingDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            child.StartInfo.EnvironmentVariables["SWSD_SETUP_READY"] = readyName;
            child.StartInfo.EnvironmentVariables.Remove("PSModulePath");
            child.Start();
            AllowSetForegroundWindow(child.Id);
            // Drain both streams. Keep only a classification from stderr, never
            // the input line, the command line, or the child's raw output.
            child.BeginOutputReadLine();
            Task<string> stderr = ClassifyError(child.StandardError);
            var timer = Stopwatch.StartNew();
            while (timer.Elapsed < TimeSpan.FromSeconds(40))
            {
                if (ready.WaitOne(100)) return CompleteLaunch(home, script, version);
                if (!child.HasExited) continue;
                if (ready.WaitOne(0)) return CompleteLaunch(home, script, version);
                string category = stderr.Wait(1000) ? stderr.Result : "early-exit";
                return Report(home, category, StartupMessage(category), version, child.ExitCode);
            }
            try { child.Kill(); }
            catch (InvalidOperationException) { }
            return Report(home, "timeout", "SWSD Setup did not open in time. " + Recovery, version);
        }
    }

    private static int CompleteLaunch(string home, string script, string version)
    {
        string root = Path.Combine(home, "client");
        string client = Path.Combine(root, version);
        if (!String.Equals(script, Path.Combine(client, Scripts[0]), StringComparison.OrdinalIgnoreCase))
            return 0; // A package launch cannot activate an installed generation.

        try
        {
            using (var identity = WindowsIdentity.GetCurrent())
            using (var deployment = new Mutex(false, @"Local\Swsd.Setup.Deployment." + identity.User.Value))
            {
                if (!TryAcquire(deployment)) return 0;
                try
                {
                    string pointer = Path.Combine(root, "active.txt");
                    if (!IsSafePath(pointer) || !IsClient(client, version)) return 0;
                    string current = ReadLine(pointer);
                    if (ParseVersion(current) != null && IsClient(Path.Combine(root, current), current)) return 0;

                    string temporary = Path.Combine(root, "active-" + Guid.NewGuid().ToString("N") + ".tmp");
                    try
                    {
                        File.WriteAllText(temporary, version + Environment.NewLine);
                        if (File.Exists(pointer)) File.Replace(temporary, pointer, null);
                        else File.Move(temporary, pointer);
                    }
                    finally { File.Delete(temporary); }
                }
                finally { deployment.ReleaseMutex(); }
            }
        }
        catch (IOException) { } // Setup is already open; retry pointer recovery on the next launch.
        catch (UnauthorizedAccessException) { }
        return 0;
    }

    private static async Task<string> ClassifyError(StreamReader error)
    {
        string category = "early-exit";
        string line;
        while ((line = await error.ReadLineAsync().ConfigureAwait(false)) != null)
        {
            // Windows PowerShell 5.1 reports Restricted as SecurityError /
            // UnauthorizedAccess with ParentContainsErrorRecordException.
            if (line == "SWSD_SETUP_POLICY" ||
                Regex.IsMatch(line, @"^\s*\+\s*FullyQualifiedErrorId\s*:\s*UnauthorizedAccess\s*$") ||
                Regex.IsMatch(line, @"^\s*\+\s*CategoryInfo\s*:\s*SecurityError:"))
                category = "script-policy";
            else if (category == "early-exit" && line == "SWSD_SETUP_STARTUP")
                category = "startup-error";
            else if (category == "early-exit" && line.IndexOf("ParserError", StringComparison.OrdinalIgnoreCase) >= 0)
                category = "script-parse";
        }
        return category;
    }

    private static string StartupMessage(string category)
    {
        if (category == "script-policy")
            return "Windows PowerShell execution policy blocked SWSD Setup. Ask IT to review the execution policy and whether the setup files are marked as downloaded from the Internet. See the SWSD Windows setup documentation.";
        return "SWSD Setup closed before it could open its window. " + Recovery;
    }

    private static int Report(string home, string category, string message, string version = null, int? exitCode = null)
    {
        try
        {
            using (var dialog = new Mutex(false, ErrorMutexName(InstanceName(home))))
            {
                if (!TryAcquire(dialog)) return 0;
                try
                {
                    string log = WriteFailureLog(home, category, version, exitCode);
                    if (log != null) message += Environment.NewLine + Environment.NewLine + "Diagnostic log: " + log;
                    MessageBox(IntPtr.Zero, message, Title, 0x00010010); // MB_SETFOREGROUND | MB_ICONERROR (MB_APPLMODAL)
                }
                finally { dialog.ReleaseMutex(); }
            }
        }
        catch (Exception) { /* Report a failure exit if Windows cannot present the dialog. */ }
        return 1;
    }

    private static string WriteFailureLog(string home, string category, string version, int? exitCode)
    {
        try
        {
            string log = Path.Combine(home, @"logs\swsd-settings.log");
            if (!IsSafePath(log)) return null;
            Directory.CreateDirectory(Path.GetDirectoryName(log));
            File.AppendAllText(log, DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture) +
                " [launcher] " + category + (version == null ? "" : " client=" + version) +
                (exitCode.HasValue ? " exit=" + exitCode.Value.ToString(CultureInfo.InvariantCulture) : "") + Environment.NewLine);
            return log;
        }
        catch (Exception) { return null; } // The error dialog can still open if logging fails.
    }
}
