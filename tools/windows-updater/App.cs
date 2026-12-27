using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("SCU Course Grabber Updater")]
[assembly: AssemblyVersion("1.0.0.0")]
internal sealed class App : Form
{
    readonly Label status = new Label();
    readonly Label details = new Label();
    readonly ProgressBar progress = new ProgressBar();
    readonly Button close = new Button();
    bool busy;

    [STAThread]
    static void Main() {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool first;
        using (var mutex = new Mutex(true, @"Local\SCU.Course.Grabber.Updater",out first)) {
            if (!first) { MessageBox.Show("另一个更新窗口正在运行。",Updater.Name); return; }
            Application.Run(new App());
        }
    }
    App() {
        Text=Updater.Name+" · Windows 更新工具";
        Font=new Font("Microsoft YaHei UI",10);
        AutoScaleMode=AutoScaleMode.Dpi;
        StartPosition=FormStartPosition.CenterScreen;
        FormBorderStyle=FormBorderStyle.FixedDialog;
        MaximizeBox=false;
        BackColor=Color.White;
        ClientSize=new Size(550,330);
        var header = new Label {Text="  SCU Course Grabber    /    版本更新",ForeColor=Color.White,
            BackColor=Color.FromArgb(174,45,24),TextAlign=ContentAlignment.MiddleLeft,Font=new Font(Font.FontFamily,14,FontStyle.Bold)};
        header.SetBounds(0,0,550,60);
        status.SetBounds(24,78,500,28);
        status.Font=new Font(Font,FontStyle.Bold);
        status.Text="正在查找插件…";
        progress.SetBounds(24,113,502,7);
        progress.Style=ProgressBarStyle.Marquee;
        details.SetBounds(24,138,502,135);
        details.ForeColor=Color.FromArgb(70,68,68);
        close.SetBounds(420,277,106,34);
        close.Text="完成";
        close.Enabled=false;
        close.Click+=(s,e)=>Close();
        Controls.AddRange(new Control[]{header,status,progress,details,close});
        AcceptButton=close;
        FormClosing+=(s,e)=>{ if(busy && e.CloseReason==CloseReason.UserClosing) e.Cancel=true; };
        Shown+=Go;
    }
    string PickFolder(string config) {
        string folder=Application.StartupPath;
        if ((ModifierKeys & Keys.Shift)==0) {
            if(File.Exists(Path.Combine(folder,"manifest.json"))) return folder;
            if(File.Exists(config)) {
                folder=File.ReadAllText(config).Trim();
                if(Path.IsPathRooted(folder) && !folder.StartsWith(@"\\") &&
                    File.Exists(Path.Combine(folder,"manifest.json"))) return Path.GetFullPath(folder);
            }
        }
        using (var picker=new OpenFileDialog()) {
            picker.Title="请选择浏览器已加载的插件文件夹中的 manifest.json";
            picker.Filter="扩展清单 (manifest.json)|manifest.json";
            picker.FileName="manifest.json";
            if(picker.ShowDialog(this)!=DialogResult.OK) return null;
            if(!string.Equals(Path.GetFileName(picker.FileName),"manifest.json",StringComparison.OrdinalIgnoreCase))
                throw new IOException("请选择 manifest.json。");
            return Path.GetDirectoryName(picker.FileName);
        }
    }
    async void Go(object sender,EventArgs args) {
        try {
            string config=Path.Combine(Updater.Home,"folder.txt");
            string root=PickFolder(config);
            if(root==null) { Close();return; }
            busy=true;
            details.Text="安装目录\r\n"+root+"\r\n\r\n更新时请勿启动监看、移动插件或关闭电脑。";
            var result=await Task.Run(()=>Updater.Run(root, text=>Invoke(new Action(()=>status.Text=text))));
            try {
                Directory.CreateDirectory(Updater.Home);
                File.WriteAllText(config,root);
            } catch { result+="\r\n未能记住目录，下次请重新选择。"; }
            status.Text=result.StartsWith("当前") ? "无需更新" : "文件更新完成";
            status.ForeColor=Color.FromArgb(8,118,85);
            details.Text=result;
        } catch(Exception e) {
            status.Text="未能完成更新";
            status.ForeColor=Color.Firebrick;
            details.Text=e.Message+"\r\n\r\n如需切换目录，按住 Shift 双击更新器。";
        } finally {
            busy=false;
            if(!IsDisposed) {
                progress.Style=ProgressBarStyle.Continuous;
                progress.Value=100;
                close.Enabled=true;
                close.Focus();
            }
        }
    }
}
