using System;
using System.Diagnostics;
using System.IO;
using System.Text;
internal static class Arranque {
    static string Quote(string value) {
        var result = new StringBuilder("\"");
        int slashes=0;
        foreach (char c in value) {
            if (c=='\\') { slashes++; continue; }
            if (c=='"') result.Append('\\', slashes*2+1);
            else result.Append('\\', slashes);
            result.Append(c);
            slashes=0;
        }
        result.Append('\\', slashes*2).Append('"');
        return result.ToString();
    }
    static int Main(string[] args) {
        try {
            string root=AppDomain.CurrentDomain.BaseDirectory;
            string script=Path.Combine(root,"ARRANQUE.ps1");
            if (!File.Exists(script)) throw new FileNotFoundException("No se encuentra ARRANQUE.ps1 al lado del ejecutable.");
            var start=new ProcessStartInfo();
            start.FileName=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),"WindowsPowerShell","v1.0","powershell.exe");
            start.Arguments="-NoLogo -NoProfile -File "+Quote(script);
            foreach (string arg in args) start.Arguments+=" "+Quote(arg);
            start.WorkingDirectory=root;
            start.UseShellExecute=false;
            using (var p=Process.Start(start)) { p.WaitForExit(); if(p.ExitCode==0 || args.Length>0) return p.ExitCode; }
        } catch (Exception e) { Console.Error.WriteLine(e.Message); }
        if (args.Length==0 && !Console.IsInputRedirected) { Console.WriteLine("Pulsa Enter para salir."); Console.ReadLine(); }
        return 1;
    }
}
