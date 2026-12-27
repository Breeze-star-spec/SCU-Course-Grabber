using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.IO.Compression;
using System.Text;
using System.Web.Script.Serialization;

static class Tests
{
    static void Assert(bool ok,string reason) { if(!ok) throw new Exception(reason); }
    static void Reject(Action action) {
        try { action(); } catch(InvalidDataException) { return; }
        throw new Exception("Expected rejection");
    }
    static void SetHash(Updater.Release rel, byte[] data) {
        using(var h=SHA256.Create()) {
            rel.assets[0].size=data.Length;
            rel.assets[0].digest="sha256:"+BitConverter.ToString(h.ComputeHash(data)).Replace("-","");
        }
    }
    static void Main(string[] args) {
        var root=Path.GetFullPath(args[0]);
        var data=File.ReadAllBytes(args[1]);
        var rel=new JavaScriptSerializer().Deserialize<Updater.Release>(File.ReadAllText(args[2]));
        rel.assets=rel.assets.Where(x=>x.name.EndsWith("-Full.zip")).ToArray();
        Assert(rel.assets.Length==1,"expected one ZIP");
        var manifest=Path.Combine(root,"manifest.json");
        var current=Updater.Local(root);
        Assert(new Version(current.version)<new Version(rel.tag_name.Substring(1)),"test requires a newer release zip");
        string tag=rel.tag_name;
        File.WriteAllText(Path.Combine(root,"keep.txt"),"preserve");
        Func<string,byte[]> fetch=url=>{
            Assert(url=="https://github.com/"+Updater.Repo+"/releases/download/"+tag+"/"+rel.assets[0].name,"source");
            return data;
        };
        var original=File.ReadAllBytes(manifest);
        var corrupt=(byte[])data.Clone();
        corrupt[0]^=1;
        Reject(()=>Updater.Update(root,current,rel,url=>corrupt,Console.WriteLine));
        Assert(File.ReadAllBytes(manifest).SequenceEqual(original),"digest failure wrote files");
        string digest=rel.assets[0].digest;
        byte[] malicious;
        using(var m=new MemoryStream()) {
            m.Write(data,0,data.Length);
            using(var z=new ZipArchive(m,ZipArchiveMode.Update,true)) z.CreateEntry("../escaped.txt");
            malicious=m.ToArray();
        }
        SetHash(rel,malicious);
        Reject(()=>Updater.Update(root,current,rel,url=>malicious,Console.WriteLine));
        Assert(!File.Exists(Path.Combine(root,"..","escaped.txt")),"unsafe path");
        rel.assets[0].size=data.Length;
        rel.assets[0].digest=digest;
        rel.prerelease=true;
        Reject(()=>Updater.Update(root,current,rel,fetch,Console.WriteLine));
        rel.prerelease=false;
        foreach(string missing in new[]{"src/catalog.json","src/independent.js","src/independentAuto.js","src/catalog.js","src/popup/library.js"}) {
            byte[] incomplete;
            using(var m=new MemoryStream()) {
                using(var srcZip=new ZipArchive(new MemoryStream(data),ZipArchiveMode.Read)) {
                    using(var dstZip=new ZipArchive(m,ZipArchiveMode.Create,true)) {
                        foreach(var entry in srcZip.Entries) {
                            if(entry.FullName==missing || entry.FullName.EndsWith("/",StringComparison.Ordinal)) continue;
                            var copy=dstZip.CreateEntry(entry.FullName);
                            using(var s=entry.Open()) using(var d=copy.Open()) s.CopyTo(d);
                        }
                    }
                }
                incomplete=m.ToArray();
            }
            SetHash(rel,incomplete);
            Reject(()=>Updater.Update(root,current,rel,url=>incomplete,Console.WriteLine));
            Assert(File.ReadAllBytes(manifest).SequenceEqual(original),"incomplete package changed manifest: "+missing);
        }
        rel.assets[0].size=data.Length;
        rel.assets[0].digest=digest;
        var existing=Directory.GetFiles(root,"*",SearchOption.AllDirectories).ToDictionary(p=>p,p=>File.ReadAllBytes(p));
        bool rolled=false;
        using(File.Open(manifest,FileMode.Open,FileAccess.Read,FileShare.Read)) {
            try { Updater.Update(root,current,rel,fetch,Console.WriteLine); }
            catch(IOException e) { rolled=e.Message.Contains("已回滚"); }
        }
        Assert(rolled,"expected automatic rollback");
        Assert(existing.All(e=>File.ReadAllBytes(e.Key).SequenceEqual(e.Value)),"rollback changed old files");
        Assert(Directory.GetFiles(root,"*",SearchOption.AllDirectories).Length==existing.Count,"new file left after rollback");
        Console.WriteLine("PASS digest, ZIP traversal, prerelease filtering, locked-file rollback");
        var result=Updater.Update(root,current,rel,fetch,Console.WriteLine);
        var backup=result.Split('\n').Last();
        Assert(File.ReadAllBytes(Path.Combine(backup,"manifest.json")).SequenceEqual(original),"backup");
        Assert(File.ReadAllText(Path.Combine(root,"keep.txt"))=="preserve","extra file");
        Assert(Updater.Local(root).version==tag.Substring(1),"version");
        using (var z=new ZipArchive(new MemoryStream(data))) {
            foreach(var e in z.Entries.Where(e=>e.FullName=="manifest.json" || e.FullName.StartsWith("src/") || e.FullName.StartsWith("icons/") || e.FullName.StartsWith("ocr/"))) {
                using(var source=e.Open()) using(var mem=new MemoryStream()) {
                    source.CopyTo(mem);
                    Assert(File.ReadAllBytes(Path.Combine(root,e.FullName)).SequenceEqual(mem.ToArray()),e.FullName);
                }
            }
        }
        Func<string,byte[]> never=url=>{ throw new Exception("Should not download"); };
        Updater.Update(root,Updater.Local(root),rel,never,Console.WriteLine);
        var curVer=new Version(tag.Substring(1));
        rel.tag_name="v"+curVer.Major+"."+curVer.Minor+"."+Math.Max(0,curVer.Build-1);
        Updater.Update(root,Updater.Local(root),rel,never,Console.WriteLine);
        Console.WriteLine("PASS upgrade, missing-module rejection, backup, identical version and downgrade prevention");
        if (args.Length>3) Console.WriteLine(Updater.Run(Path.GetFullPath(args[3]), Console.WriteLine));
    }
}
