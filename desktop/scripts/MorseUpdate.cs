// Built with the Windows .NET Framework compiler. Runs from the user's
// update cache, outside the directory being replaced, without elevation.
using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;

class MorseUpdate {
    static void CheckTree(string root, string dir, HashSet<string> expected) {
        foreach (string path in Directory.EnumerateFileSystemEntries(dir)) {
            FileAttributes attr = File.GetAttributes(path);
            if ((attr & FileAttributes.ReparsePoint) != 0 ||
                !expected.Remove(path.Substring(root.Length + 1).Replace('\\','/')))
                throw new IOException("Extract Morse into its own folder before updating.");
            if ((attr & FileAttributes.Directory) != 0) CheckTree(root, path, expected);
        }
    }

    static void CheckInstall(string dir, string exe, string version) {
        if (Directory.GetParent(dir) == null || (File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0 ||
            !File.Exists(Path.Combine(dir, exe)) || !File.Exists(Path.Combine(dir, "resources", "app.asar")) ||
            !File.Exists(Path.Combine(dir, "resources", "MorseUpdate.exe")))
            throw new IOException("Missing Morse files.");
        string[] lines = File.ReadAllLines(Path.Combine(dir, "resources", "morse-files.txt"));
        if (lines.Length < 2 || lines[0] != version) throw new IOException("Unexpected Morse version.");
        var entries = new HashSet<string>(lines, StringComparer.OrdinalIgnoreCase);
        entries.Remove(version);
        CheckTree(dir, dir, entries);
        if (entries.Count != 0) throw new IOException("Incomplete Morse installation.");
    }

    static void Move(string from, string to) {
        // Antivirus and Chromium child processes can hold short-lived file locks.
        for (int i=0; ; i++) {
            try { Directory.Move(from, to); return; }
            catch (IOException) { if (i >= 39) throw; }
            catch (UnauthorizedAccessException) { if (i >= 39) throw; }
            Thread.Sleep(250);
        }
    }

    static void Replace(string binary, string archive, string digest, string current, string next) {
        string root = Path.GetDirectoryName(binary), exe = Path.GetFileName(binary);
        if (exe != "Morse.exe" && exe != "Morse Dev.exe") throw new IOException("Unknown executable.");
        string work = Path.Combine(Directory.GetParent(root).FullName, ".morse-" + Guid.NewGuid().ToString("N"));
        string stage = Path.Combine(work, "new"), old = Path.Combine(work, "previous");
        CheckInstall(root, exe, current);
        Directory.CreateDirectory(work);
        try {
            // Hash and extract through the same read-locked file handle.
            using (var input = File.Open(archive, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (var sha = SHA256.Create()) {
                string actual = BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
                if (actual != digest) throw new IOException("The downloaded update changed.");
                input.Position = 0;
                using (var zip = new ZipArchive(input, ZipArchiveMode.Read)) zip.ExtractToDirectory(stage);
            }
            CheckInstall(stage, exe, next);
            Move(root, old);
            // A file might have appeared while the archive was being extracted.
            // Recheck the moved directory before committing the swap.
            try { CheckInstall(old, exe, current); Move(stage, root); }
            catch { Move(old, root); throw; }
            try { Directory.Delete(old, true); File.Delete(archive); } catch (IOException) {} catch (UnauthorizedAccessException) {}
        } finally {
            // Never remove a backup left by a failed rollback.
            try {
                if (Directory.Exists(stage)) Directory.Delete(stage, true);
                if (!Directory.Exists(old)) Directory.Delete(work);
            } catch (IOException) {} catch (UnauthorizedAccessException) {}
        }
    }

    static int Main(string[] args) {
        if (args.Length != 6) return 2;
        try {
            Process parent = null;
            try { parent = Process.GetProcessById(Int32.Parse(args[0])); } catch (ArgumentException) {}
            if (parent != null && !parent.WaitForExit(60000)) throw new IOException("Morse is still running.");
            string archive = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "pending.zip");
            Replace(args[1], archive, args[2], args[4], args[5]);
            if (args[3] == "restart") Process.Start(new ProcessStartInfo(args[1]) {
                WorkingDirectory = Path.GetDirectoryName(args[1]), UseShellExecute = false
            });
            return 0;
        } catch (Exception error) {
            if (Environment.UserInteractive && args[3] != "test")
                MessageBox.Show("Could not update Morse. " + error.Message + "\nDownload the ZIP from GitHub to update manually.",
                                "Morse", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
    }
}
