using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using System.Diagnostics;
using System.Runtime.Loader;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
var input = JsonNode.Parse(Console.In.ReadToEnd())!;
var sources = input["sources"]!.AsObject().ToDictionary(x => x.Key, x => (string)x.Value!);
var file = (string)input["file"]!;
var sites = input["sites"]!.AsArray();
var results = new List<object>();
try {
    if (input["clang"] is JsonNode executable)
        await Clang(executable.GetValue<string>());
    else {
        // Resolve the installed SDK's compiler without shipping a private copy.
        var sdk = Path.Combine(Path.GetDirectoryName(Environment.ProcessPath!)!, "sdk");
        var compiler = Directory.GetDirectories(sdk)
            .Where(d => Path.GetFileName(d).StartsWith(Environment.Version.Major + "."))
            .OrderByDescending(d => Version.TryParse(Path.GetFileName(d), out var v) ? v : new Version())
            .Select(d => Path.Combine(d,"Roslyn","bincore")).FirstOrDefault(Directory.Exists)
            ?? throw new InvalidOperationException("Install the .NET SDK matching runtime " + Environment.Version.Major);
        AssemblyLoadContext.Default.Resolving += (ctx, name) => {
            var path = Path.Combine(compiler, name.Name + ".dll");
            return File.Exists(path) ? ctx.LoadFromAssemblyPath(path) : null;
        };
        Roslyn();
    }
    Console.Write(JsonSerializer.Serialize(results));
} catch(Exception e) { Console.Error.Write(e.Message); Environment.ExitCode=1; }

void Roslyn() {
    var trees = sources.Select(kv=>CSharpSyntaxTree.ParseText(kv.Value,path:kv.Key)).ToList();
    var target = trees.Single(t=>t.FilePath==file);
    trees.Add(CSharpSyntaxTree.ParseText("global using System; global using System.Collections.Generic; global using System.Threading.Tasks; global using System.Linq;"));
    var refs = ((string)AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES")!).Split(Path.PathSeparator)
        .Select(p=>MetadataReference.CreateFromFile(p));
    var compilation = CSharpCompilation.Create("Inspection", trees, refs);
    var model = compilation.GetSemanticModel(target);
    foreach(var site in sites) {
        int row=(int)site!["line"]!-1, column=(int)site["utf16"]!;
        if(row<0||row>=target.GetText().Lines.Count) continue;
        var line=target.GetText().Lines[row];
        if(column>=line.Span.Length)continue;
        var expr=target.GetRoot().FindToken(line.Start+column).Parent?.AncestorsAndSelf().OfType<InvocationExpressionSyntax>().FirstOrDefault();
        if(expr==null||model.GetSymbolInfo(expr).Symbol is not IMethodSymbol method)continue;
        var loc=(method.ReducedFrom??method).OriginalDefinition.Locations.FirstOrDefault(l=>l.IsInSource);
        if(loc==null)continue;
        var span=loc.GetLineSpan();
        results.Add(new {site, file=span.Path,line=span.StartLinePosition.Line+1,name=method.Name});
    }
}
async Task Clang(string exe) {
    // Synthetic tree, no compilation database, project flags or .clangd settings.
    var root=Path.GetFullPath(".")+Path.DirectorySeparatorChar;
    var paths=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
    foreach(var (key,text) in sources) {
        var path=Path.GetFullPath(key);
        if(!path.StartsWith(root,StringComparison.OrdinalIgnoreCase)||key.Contains(':'))continue;
        paths[path]=key;
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await File.WriteAllTextAsync(path,text);
    }
    var uri=new Uri(Path.GetFullPath(file)).AbsoluteUri;
    using var proc=Process.Start(new ProcessStartInfo(exe,"--background-index=false --enable-config=false --clang-tidy=false --log=error -j=2"){
        RedirectStandardOutput=true, RedirectStandardInput=true, RedirectStandardError=true, UseShellExecute=false, CreateNoWindow=true
    })!;
    proc.BeginErrorReadLine();
    using var limit=new CancellationTokenSource(TimeSpan.FromSeconds(40));
    var token=limit.Token;
    var output=proc.StandardOutput.BaseStream;
    async Task Send(object request) {
        var data=JsonSerializer.SerializeToUtf8Bytes(request);
        var stream=proc.StandardInput.BaseStream;
        await stream.WriteAsync(Encoding.ASCII.GetBytes($"Content-Length: {data.Length}\r\n\r\n"),token);
        await stream.WriteAsync(data,token);
        await stream.FlushAsync(token);
    }
    async Task<JsonNode?> Reply(int id) {
        while(true){
            var header=new StringBuilder();
            var one=new byte[1];
            do {
                await output.ReadExactlyAsync(one,token);
                header.Append((char)one[0]);
                if(header.Length>4096)throw new InvalidDataException();
            } while(!header.ToString().EndsWith("\r\n\r\n"));
            var length=int.Parse(header.ToString().Split("\r\n").First(s=>s.StartsWith("Content-Length:")).Split(':')[1]);
            if(length>16000000)throw new InvalidDataException();
            var data=new byte[length];
            await output.ReadExactlyAsync(data,token);
            var reply=JsonNode.Parse(data)!;
            if(reply["id"]?.ToString()==id.ToString())return reply["result"];
        }
    }
    try {
        await Send(new {jsonrpc="2.0",id=1,method="initialize",@params=new {processId=Environment.ProcessId,rootUri=new Uri(root).AbsoluteUri,capabilities=new {}}});
        await Reply(1);
        await Send(new {jsonrpc="2.0",method="initialized",@params=new {}});
        await Send(new {jsonrpc="2.0",method="textDocument/didOpen",@params=new {textDocument=new {uri,languageId="cpp",version=1,text=sources[file]}}});
        int id=1;
        foreach(var site in sites){
            var position=new {line=(int)site!["line"]!-1,character=(int)site["utf16"]!};
            await Send(new {jsonrpc="2.0",id=++id,method="textDocument/definition",@params=new {textDocument=new {uri},position}});
            if(await Reply(id) is not JsonArray {Count:1} locations)continue;
            var loc=locations[0]!;
            if(paths.TryGetValue(new Uri((string)loc["uri"]!).LocalPath,out var key))
                results.Add(new {site,file=key,line=(int)loc["range"]!["start"]!["line"]!+1,name=(string)site["name"]!});
        }
    } finally { if(!proc.HasExited)proc.Kill(true); }
}
