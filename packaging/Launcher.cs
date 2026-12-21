using System;
using System.IO;
using System.Diagnostics;
using System.Windows.Forms;
using System.Reflection;
[assembly: AssemblyTitle("拾言 · 抖音互动工作台")]
[assembly: AssemblyProduct("拾言")]
[assembly: AssemblyVersion("1.1.1.0")]
[assembly: AssemblyFileVersion("1.1.1.0")]

class Shiyan {
    [STAThread]
    static int Main(string[] args) {
        Application.EnableVisualStyles();
        try {
            var home = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "douyin-cli");
            var node = Path.Combine(home,"runtime","node.exe");
#if WORKSPACE
            bool publish = true;
            bool external = false;
            if (!File.Exists(node))
                node = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "node", "node.exe");
            if (!File.Exists(node))
                node = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
            var command = "studio\\launch.js";
#else
            bool publish = Array.IndexOf(args, "--publish") >= 0;
            bool external = Array.IndexOf(args, "--external") >= 0;
            if (publish && MessageBox.Show("此入口允许在抖音公开发布。工作台仍默认进入演示模式，自动发送默认关闭。\n\n只需生成草稿请点「否」，再双击桌面上的「拾言」。\n是否允许本次使用发布功能？",
                    "拾言 · 允许发布", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return 0;
            var command = "studio\\launch.js --installed";
#endif
            if (!File.Exists(node)) throw new FileNotFoundException("找不到 Node.js。请检查运行环境或从个人备份恢复 runtime 文件夹。");
            if (!File.Exists(Path.Combine(home,"studio","launch.js"))) throw new FileNotFoundException("请把启动器放在 douyin-cli 文件夹旁边。");
            var start = new ProcessStartInfo(node, command) {
                WorkingDirectory = home, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardError = true, StandardErrorEncoding = System.Text.Encoding.UTF8
            };
            foreach(string k in new []{"NODE_OPTIONS","NODE_PATH","NODE_ENV","DOUYIN_STORAGE_DIR"}) start.EnvironmentVariables.Remove(k);
            start.EnvironmentVariables["STUDIO_READ_ONLY"] = publish ? "0" : "1";
            start.EnvironmentVariables["STUDIO_LOCAL_VISION"] = external ? "0" : "1";
            using (var child = Process.Start(start)) {
                string errors = "";
                child.ErrorDataReceived += (s,e) => {
                    if (e.Data == null) return;
                    if (e.Data.StartsWith("请在浏览器打开 http://127.0.0.1:19423"))
                        MessageBox.Show(e.Data, "拾言 · 工作台已启动", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    if (errors.Length < 700) errors += e.Data + "\n";
                };
                child.BeginErrorReadLine();
                child.WaitForExit();
                if (child.ExitCode != 0) throw new Exception(String.IsNullOrWhiteSpace(errors) ?
                    "启动失败，请检查安装是否完整、端口是否被占用。" : errors.Trim());
            }
            return 0;
        } catch(Exception error) {
            MessageBox.Show(error.Message, "拾言 · 无法启动", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
    }
}
