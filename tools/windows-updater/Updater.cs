// SCU Course Grabber — standalone updater for an unpacked Windows installation.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

internal static class Updater
{
    public const string Repo = "Breeze-star-spec/SCU-Course-Grabber";
    public const string Name = "SCU Course Grabber";
    const int MaxZip = 16 * 1024 * 1024;
    static readonly StringComparer CI = StringComparer.OrdinalIgnoreCase;
    public static readonly string Home = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SCU Course Grabber Updater");

    public sealed class Asset {
        public string name { get; set; }
        public string state { get; set; }
        public long size { get; set; }
        public string digest { get; set; }
    }
    public sealed class Release {
        public string tag_name { get; set; }
        public bool? draft { get; set; }
        public bool? prerelease { get; set; }
        public Asset[] assets { get; set; }
    }
    public sealed class Manifest {
        public string name { get; set; }
        public int manifest_version { get; set; }
        public string version { get; set; }
        public Dictionary<string,string> background { get; set; }
        public Dictionary<string,object> action { get; set; }
        public string[] permissions { get; set; }
        public string[] host_permissions { get; set; }
    }
    static void Require(bool ok, string why) {
        if (!ok) throw new InvalidDataException(why);
    }
    static T Parse<T>(byte[] data) {
        return new JavaScriptSerializer().Deserialize<T>(new UTF8Encoding(false,true).GetString(data).TrimStart('\uFEFF'));
    }
    static Version Number(string value) {
        Require(Regex.IsMatch(value ?? "", @"\A(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2,3}\z"), "无法确认版本号。");
        var n = new Version(value);
        Require(new[]{n.Major,n.Minor,n.Build,n.Revision}.All(v=>v<=65535), "版本号超出范围。");
        return new Version(n.Major,n.Minor,n.Build,Math.Max(0,n.Revision));
    }

    // HTTPS only. Redirects are allowed only to GitHub's release asset hosts.
    static byte[] Fetch(string url, int limit, bool asset) {
        using (var handler = new HttpClientHandler { AllowAutoRedirect=false, UseCookies=false })
        using (var client = new HttpClient(handler)) {
            client.DefaultRequestHeaders.UserAgent.ParseAdd("SCU-Course-Grabber-Updater/1.0");
            client.MaxResponseContentBufferSize = limit;
            client.Timeout = TimeSpan.FromSeconds(45);
            var uri = new Uri(url);
            for (int i=0; i<4; ++i) {
                using (var response = client.GetAsync(uri).GetAwaiter().GetResult()) {
                    int status = (int)response.StatusCode;
                    if (status == 200) return response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult();
                    if (!asset || status<300 || status>399 || response.Headers.Location==null)
                        throw new IOException("GitHub 请求失败（HTTP " + status + "），请稍后重试。");
                    uri = new Uri(uri, response.Headers.Location);
                    Require(uri.Scheme=="https" && uri.IsDefaultPort && uri.UserInfo.Length==0 &&
                        (uri.Host=="release-assets.githubusercontent.com" || uri.Host=="objects.githubusercontent.com"),
                        "下载地址不属于预期的 GitHub 附件服务器。");
                }
            }
            throw new IOException("下载跳转次数过多。");
        }
    }

    public static string Run(string root, Action<string> report) {
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        report("正在核对本地版本…");
        var current = Local(root);
        report("当前 v"+current.version+"，正在检查 GitHub 正式版…");
        var data = Fetch("https://api.github.com/repos/"+Repo+"/releases/latest", 1024*1024, false);
        return Update(root, current, Parse<Release>(data), url=>Fetch(url,MaxZip,true), report);
    }

    public static string Update(string root, Manifest current, Release release, Func<string,byte[]> download, Action<string> report) {
        Require(release != null && release.draft==false && release.prerelease==false &&
            (release.tag_name ?? "").StartsWith("v", StringComparison.Ordinal), "未找到可信的正式版信息。");
        string version = release.tag_name.Substring(1);
        if (Number(version) <= Number(current.version)) return "当前为 v"+current.version+"，无需更新。";
        string name = "SCU-Course-Grabber-"+release.tag_name+"-Full.zip";
        var asset = (release.assets ?? new Asset[0]).SingleOrDefault(a=>a.name==name && a.state=="uploaded");
        Require(asset!=null && asset.size>0 && asset.size<=MaxZip, "该版本还没有可用的完整包，请稍后再试。");
        Require(Regex.IsMatch(asset.digest ?? "", @"\Asha256:[a-fA-F0-9]{64}\z"), "发布包缺少 SHA-256 校验值，已停止更新。");
        report("正在下载 v"+version+" 完整包…");
        var bytes = download("https://github.com/"+Repo+"/releases/download/"+release.tag_name+"/"+name);
        report("正在校验 SHA-256 和插件清单…");
        using (var sha = SHA256.Create()) {
            string actual = "sha256:"+BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","");
            Require(bytes.Length==asset.size && CI.Equals(actual,asset.digest), "完整包校验失败，原文件未动。");
        }
        var files = ReadZip(bytes);
        var next = Identify(files["manifest.json"], files.ContainsKey);
        Require(next.version == version && next.name == Name, "安装包与发布版本不匹配。");
        Require(!(next.permissions ?? new string[0]).Except(current.permissions ?? new string[0]).Any() &&
                !(next.host_permissions ?? new string[0]).Except(current.host_permissions ?? new string[0]).Any(),
                "新版增加了权限，请先查看发布说明并手动升级。");
        Require(Local(root).version == current.version, "安装目录已发生变化，请重新检查。");
        var backup = Install(root, files, current.version, report);
        return "已更新到 v"+version+"。请在浏览器扩展管理页点「重新加载」，再刷新教务页。\r\n\r\n旧版备份位置\r\n"+backup;
    }

    static Manifest Identify(byte[] json, Func<string,bool> exists) {
        var m=Parse<Manifest>(json);
        Require(m!=null && m.manifest_version==3 && (m.name==Name || m.name=="川大余课提醒"), "这个目录不是 SCU Course Grabber。");
        Number(m.version);
        string worker;
        object popup;
        Require(m.background!=null && m.background.TryGetValue("service_worker",out worker) &&
            (worker=="src/worker.js" || worker=="worker.js") && exists(worker) &&
            m.action!=null && m.action.TryGetValue("default_popup",out popup) &&
            ((string)popup=="src/popup/popup.html" || (string)popup=="popup.html") && exists((string)popup),
            "扩展入口不完整，请选择正确的安装目录。");
        return m;
    }
    public static Manifest Local(string root) {
        Require(!root.StartsWith(@"\\") && Directory.GetParent(root)!=null, "请使用本地磁盘中的独立插件目录。");
        Require(!Directory.Exists(Path.Combine(root,".git")) && !File.Exists(Path.Combine(root,".git")),
            "这是 Git 开发目录。请使用解压安装的插件目录。");
        string file = Target(root,"manifest.json");
        Require(File.Exists(file) && new FileInfo(file).Length<256*1024, "找不到有效的 manifest.json。");
        return Identify(File.ReadAllBytes(file), rel=>File.Exists(Target(root,rel)));
    }

    static void CheckPath(string rel) {
        Require(rel.Length>0 && rel.Length<180 && !rel.Contains("\\") && !rel.Contains(":") && !rel.Contains("~"),
            "压缩包包含不安全的文件名。");
        foreach (var part in rel.Split('/')) {
            Require(part.Length>0 && part!="." && part!=".." && part.TrimEnd(' ','.')==part &&
                part.IndexOfAny(Path.GetInvalidFileNameChars())<0 &&
                !Regex.IsMatch(part,@"^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)",RegexOptions.IgnoreCase),
                "压缩包包含非法路径。");
        }
    }
    static string Target(string root, string rel) {
        CheckPath(rel);
        string file = Path.GetFullPath(Path.Combine(root,rel));
        Require(file.StartsWith(root.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase),"文件超出插件目录。");
        for (string p=file; p!=null; p=Path.GetDirectoryName(p)) {
            try { Require((File.GetAttributes(p)&FileAttributes.ReparsePoint)==0,"不支持符号链接、目录联接或云占位文件。"); }
            catch (FileNotFoundException) {}
            catch (DirectoryNotFoundException) {}
        }
        return file;
    }
    static Dictionary<string,byte[]> ReadZip(byte[] bytes) {
        var files = new Dictionary<string,byte[]>(CI);
        var names = new HashSet<string>(CI);
        long total=0;
        using(var zip=new ZipArchive(new MemoryStream(bytes),ZipArchiveMode.Read)) {
            Require(zip.Entries.Count<=512,"压缩包文件过多。");
            foreach(var item in zip.Entries) {
                string rel=item.FullName;
                bool dir=rel.EndsWith("/",StringComparison.Ordinal);
                CheckPath(dir ? rel.Substring(0,rel.Length-1) : rel);
                Require(names.Add(rel),"压缩包存在同名文件。");
                if(dir) continue;
                total+=item.Length;
                Require(item.Length>=0 && item.Length<=8*1024*1024 && total<=32*1024*1024,"解压文件过大。");
                // Only manage runtime files. Leave the updater, user data and development files alone.
                if (rel!="manifest.json" && !Regex.IsMatch(rel,@"\A(src|icons|ocr)/[^:]+\.(js|html|css|json|png|svg|txt|scuocr)\z"))
                    continue;
                var buf = new byte[(int)item.Length];
                using (var stream=item.Open()) {
                    int offset=0;
                    while (offset<buf.Length) {
                        int count=stream.Read(buf,offset,buf.Length-offset);
                        Require(count>0,"压缩包内容不完整。");
                        offset+=count;
                    }
                    Require(stream.ReadByte()==-1,"压缩包文件长度异常。");
                }
                files.Add(rel,buf);
            }
        }
        foreach(string path in new[]{"manifest.json","src/worker.js","src/page.js","src/ui.css","src/popup/popup.html",
            "src/popup/popup.js","src/popup/view.js","src/popup/updates.js","src/updates.js",
            "src/independent.js","src/independentAuto.js","src/catalog.js","src/catalog.json","src/popup/library.js",
            "icons/16.png","icons/32.png","icons/48.png","icons/128.png","ocr/content.js",
            "ocr/model-assets.js","ocr/centroid-engine.js","ocr/zhjw-engine.js","ocr/autologin.js",
            "src/demo/demo.html","src/demo/demo.css","src/demo/demo.js"})
            Require(files.ContainsKey(path),"完整包缺少 "+path);
        return files;
    }

    static void Write(string dest, byte[] data) {
        Directory.CreateDirectory(Path.GetDirectoryName(dest));
        string tmp=Path.Combine(Path.GetDirectoryName(dest),".scu-"+Guid.NewGuid().ToString("N")+".tmp");
        try {
            using (var stream=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write)) {
                stream.Write(data,0,data.Length);
                stream.Flush(true);
            }
            if(File.Exists(dest)) File.Replace(tmp,dest,null);
            else File.Move(tmp,dest);
        } finally { if(File.Exists(tmp)) File.Delete(tmp); }
    }

    static string Install(string root, Dictionary<string,byte[]> files, string old, Action<string> report) {
        string backup=Path.Combine(Home,"Backups",DateTime.Now.ToString("yyyyMMdd-HHmmss")+"-v"+old+"-"+Guid.NewGuid().ToString("N").Substring(0,8));
        var order=files.Keys.OrderBy(p=>p=="manifest.json"?1:0).ThenBy(p=>p,StringComparer.Ordinal).ToArray();
        var applied=new Stack<string>();
        report("正在备份 v"+old+"…");
        Directory.CreateDirectory(backup);
        foreach(string rel in order) {
            string dest=Target(root,rel), copy=Target(backup,rel);
            Require(!Directory.Exists(dest),"目标路径已被文件夹占用，未更新。");
            if(!File.Exists(dest)) continue;
            Directory.CreateDirectory(Path.GetDirectoryName(copy));
            File.Copy(dest,copy);
        }
        try {
            report("正在替换插件文件…");
            foreach(string rel in order) {
                string dest=Target(root,rel);
                Write(dest,files[rel]);
                applied.Push(rel);
                Require(File.ReadAllBytes(dest).SequenceEqual(files[rel]),"写入校验失败。");
            }
            Require(Local(root).version==Parse<Manifest>(files["manifest.json"]).version,"本地版本核对失败。");
        } catch(Exception e) {
            bool rollback=true;
            foreach(string rel in applied) {
                try {
                    string dest=Target(root,rel),copy=Target(backup,rel);
                    if(File.Exists(copy)) Write(dest,File.ReadAllBytes(copy));
                    else File.Delete(dest);
                } catch { rollback=false; }
            }
            throw new IOException((rollback?"更新失败，已回滚本次写入。":"回滚未完成，请从备份恢复。")+"\r\n"+e.Message+"\r\n"+backup,e);
        }
        return backup;
    }
}
